# Authenticated, opt-in OTA handling on the existing Desktop Agent heartbeat.
# No independent poller, updater startup registration, or server-provided executable.
function Get-DesktopAgentOtaContext {
 [CmdletBinding()]
 param([string]$RuntimeRoot,[string]$BaseUrl,[string]$TokenFile,[string]$CatalogPath,[string]$SapProfilePath,
  [scriptblock]$Send,[scriptblock]$Observe,[scriptblock]$StartOnce)
 try {
  if($BaseUrl -cne 'https://sigactiva.vercel.app' -or -not $Send -or -not $Observe -or -not $StartOnce){return $null}
  . (Join-Path $PSScriptRoot 'NativeLauncher.ps1')
  $marker=Get-OtaSafeAbsoluteFile (Join-Path $RuntimeRoot 'ota-activation.json')
  if((Get-Item -LiteralPath $marker).Length -gt 2048){return $null}
  $m=[IO.File]::ReadAllText($marker)|ConvertFrom-Json -AsHashtable
  $profile=Get-OtaSafeAbsoluteFile $m.profilePath
  if((Get-Item -LiteralPath $profile).Length -gt 65536){return $null}
  $p=[IO.File]::ReadAllText($profile)|ConvertFrom-Json -AsHashtable
  $root=(Get-Item -LiteralPath $RuntimeRoot -ErrorAction Stop).FullName
  $profileRoot=Split-Path -Parent $profile
  $id='^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
  if($p.InstallId -cnotmatch '^[a-f0-9]{32}$' -or $p.DeviceId -cnotmatch $id -or $p.DeviceId -ceq [guid]::Empty.ToString() -or
     $p.Origin -cne $BaseUrl -or $p.PinnedOrigin -cne $BaseUrl -or $p.ExpectedChannel -cne 'production' -or
     $p.Root -ine $profileRoot -or $p.RuntimeRoot -ine $root -or
     $profileRoot -ine (Join-Path (Split-Path -Parent $root) ('DesktopAgentOta-production-'+$p.InstallId)) -or
     [IO.Path]::GetFileName($profile) -cne 'ota-profile.json' -or
     $p.DeviceCngKeyName -cne ('SIGActiva-OTA-production-'+$p.InstallId) -or
     $p.SignerKeyId -cnotmatch '^ota-prod-[a-f0-9]{24}$'){return $null}
  foreach($pair in @(@($p.PairingTokenFile,$TokenFile),@($p.Catalog,$CatalogPath),@($p.SapProfile,$SapProfilePath))){
   if((Get-OtaSafeAbsoluteFile $pair[0]) -ine (Get-OtaSafeAbsoluteFile $pair[1])){return $null}
  }
  @{ Profile=$p; ProfilePath=$profile; Send=$Send; Observe=$Observe; StartOnce=$StartOnce }
 }catch{return $null}
}
function Get-DesktopAgentOtaField($Object,[string]$Name){
 if($null -eq $Object){return}
 if($Object -is [System.Collections.IDictionary]){return $Object[$Name]}
 $property=$Object.PSObject.Properties[$Name]
 if($null -ne $property){return $property.Value}
}
function Invoke-DesktopAgentOtaHeartbeat {
 [CmdletBinding()]
 param([hashtable]$Context,$Heartbeat,[string]$State)
 if(-not $Context -or $State -cnotin 'READY','WAITING_LOGIN' -or (Get-DesktopAgentOtaField $Heartbeat 'ok') -ne $true){return}
 $p=$Context.Profile
 if((Get-DesktopAgentOtaField $Heartbeat 'deviceId') -cne $p.DeviceId){return}
 $hint=Get-DesktopAgentOtaField $Heartbeat 'ota'
 $id='^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
 try{
  if($null -eq $hint -or $hint.protocol -ne 1 -or $hint.baseline -cnotin 'ENROLL','RENEW','READY' -or $hint.assigned -isnot [bool]){return}
  if($hint.assigned -and ($hint.targetId -cnotmatch $id -or $hint.releaseId -cnotmatch $id -or $hint.baseline -ceq 'ENROLL')){return}
  if(-not $hint.assigned -and $hint.baseline -ceq 'READY'){return}
  # This callback attests the installed publisher-verified slot and the live worker's boot ID.
  $obs=& $Context.Observe $Context
  if($obs.healthy -ne $true -or $obs.startId -cnotmatch $id -or $obs.startId -ceq [guid]::Empty.ToString() -or
     $obs.packageSha256 -cnotmatch '^[a-f0-9]{64}$' -or
     ($obs.sequence -isnot [int] -and $obs.sequence -isnot [long]) -or $obs.sequence -lt 1 -or $obs.sequence -gt 2147483647){return}
  $tuple=@{protocol=1;startId=$obs.startId;sequence=[long]$obs.sequence;packageSha256=$obs.packageSha256}
  $handle=[Security.Cryptography.CngKey]::Open($p.DeviceCngKeyName,[Security.Cryptography.CngProvider]::MicrosoftSoftwareKeyStorageProvider)
  try{
   $key=[Security.Cryptography.ECDsaCng]::new($handle)
   try{
    if($key.KeySize -ne 256){return}
    $b64={param([byte[]]$bytes)[Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+','-').Replace('/','_')}
    if($hint.baseline -ceq 'ENROLL'){
     if($p.SeedReleaseId -cnotmatch $id){return}
     $spki=$key.ExportSubjectPublicKeyInfo()
     $fingerprint=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($spki)).ToLowerInvariant()
     $seed=$tuple+@{releaseId=$p.SeedReleaseId;publicKey=(&$b64 $spki)}
     $challenge=& $Context.Send '/api/desktop-agent/ota/enroll' ($seed+@{action='challenge'})
     $challengeNonce=Get-DesktopAgentOtaField $challenge 'nonce'
     if((Get-DesktopAgentOtaField $challenge 'status') -ceq 'ALREADY_ENROLLED' -or $challengeNonce -cnotmatch '^[A-Za-z0-9_-]{43}$'){return}
     $message=@('sigactiva-ota-paired-enrollment-v1',$p.DeviceId,'production',$p.SeedReleaseId,[long]$obs.sequence,$obs.packageSha256,$obs.startId,$fingerprint,$challengeNonce)
     $sig=$key.SignData([Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $message -Compress)),[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.DSASignatureFormat]::IeeeP1363FixedFieldConcatenation)
     $null=& $Context.Send '/api/desktop-agent/ota/enroll' ($seed+@{action='confirm';nonce=$challengeNonce;proof=(&$b64 $sig)})
     return
    }
    $nonce=Get-DesktopAgentOtaField (& $Context.Send '/api/desktop-agent/ota' ($tuple+@{action='baselineChallenge'})) 'restartNonce'
    if($nonce -cnotmatch '^[A-Za-z0-9_-]{43}$'){return}
    $message=@('sigactiva-ota-process-proof-v1',$p.DeviceId,'baseline',1,'heartbeat',$obs.startId,[long]$obs.sequence,$obs.packageSha256,$true,$null,$null,$null,$nonce,$null)
    $sig=$key.SignData([Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $message -Compress)),[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.DSASignatureFormat]::IeeeP1363FixedFieldConcatenation)
    $ack=& $Context.Send '/api/desktop-agent/ota' ($tuple+@{action='heartbeat';healthy=$true;restartNonce=$nonce;proof=(&$b64 $sig)})
    if($hint.assigned -and (Get-DesktopAgentOtaField $ack 'pending') -eq $true){
     # This adapter owns the existing lease, signed package, and actual arm/readback.
     # Returning HANDOFF_ACCEPTED prematurely would release the only SAP worker mutex.
     $result=& $Context.StartOnce $Context $hint.targetId $hint.releaseId
     if($result -is [string] -and $result -ceq 'HANDOFF_ACCEPTED'){return 'HANDOFF_ACCEPTED'}
    }
   }finally{$key.Dispose()}
  }finally{$handle.Dispose()}
 }catch{return}
}
