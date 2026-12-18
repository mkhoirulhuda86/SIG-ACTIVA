# Fixed local bridge for the normal Windows worker. No startup registration.
# A verified detached updater must report the exact arm acknowledgment before the agent yields.
function Get-DesktopAgentOtaHandoffAdapters {
 [CmdletBinding()]
 param([string]$RuntimeRoot,[string]$RunnerPath,[string]$BaseUrl,[string]$TokenFile,[string]$CatalogPath,[string]$SapProfilePath,[hashtable]$BootIdentity)
 try{
  if(-not [OperatingSystem]::IsWindows() -or $PSVersionTable.PSVersion -lt [version]'7.2'){return $null}
  . (Join-Path $PSScriptRoot 'Verify-DesktopAgentPackage.ps1')
  . (Join-Path $PSScriptRoot 'Invoke-DesktopAgentActivation.ps1')
  . (Join-Path $PSScriptRoot 'NativeLauncher.ps1')
  . (Join-Path $PSScriptRoot 'Get-DesktopAgentOtaBootObservation.ps1')
  $root=[IO.Path]::GetFullPath($RuntimeRoot)
  Assert-OtaLocalDirectory $root
  $marker=Get-OtaSafeAbsoluteFile (Join-Path $root 'ota-activation.json')
  if((Get-Item -LiteralPath $marker).Length -gt 2048){return $null}
  $map=Read-OtaState $marker
  $pf=Get-OtaSafeAbsoluteFile $map.profilePath
  if((Get-Item -LiteralPath $pf).Length -gt 65536){return $null}
  $p=Read-OtaState $pf
  $origin=$BaseUrl.TrimEnd('/')
  if($p.Origin -cne $origin -or $p.PinnedOrigin -cne $origin -or -not (Test-OtaChannelOrigin $p.ExpectedChannel $origin) -or
    $p.RuntimeRoot -ine $root -or $p.InstallId -cnotmatch '^[a-f0-9]{32}$' -or
    $p.Root -ine (Join-Path ([IO.Path]::GetDirectoryName($root)) ('DesktopAgentOta-'+$p.ExpectedChannel+'-'+$p.InstallId)) -or
    $pf -ine (Join-Path $p.Root 'ota-profile.json')){return $null}
  foreach($entry in @(@($p.PairingTokenFile,$TokenFile),@($p.Catalog,$CatalogPath),@($p.SapProfile,$SapProfilePath))){
   if((Get-OtaSafeAbsoluteFile $entry[0]) -ine (Get-OtaSafeAbsoluteFile $entry[1])){return $null}
  }
  $tokenPath=Get-OtaSafeAbsoluteFile $TokenFile
  $current=Read-OtaState (Get-OtaSafeAbsoluteFile (Join-Path $p.Root 'current.json'))
  Assert-OtaSlotIdentity $current (Join-Path $p.Root 'slots')
  if($current.manifestSha256 -cnotmatch '^[a-f0-9]{64}$'){return $null}
  $proofRoot=Join-Path (Join-Path $p.Root 'verified-manifests') $current.manifestSha256
  $mf=Get-OtaSafeAbsoluteFile (Join-Path $proofRoot 'manifest.json')
  $sig=Get-OtaSafeAbsoluteFile (Join-Path $proofRoot 'manifest.sig')
  $observeSigned=New-DesktopAgentOtaBootObservation -RunnerPath $RunnerPath -StateRoot $p.Root -ManifestPath $mf -SignaturePath $sig -PublisherModulus $p.PublisherModulus -PublisherExponent $p.PublisherExponent -ExpectedChannel $p.ExpectedChannel -BootIdentity $BootIdentity
  # The executable updater is installer-owned, not part of the replaceable OTA payload.
  # Its hash must be recorded by the trusted local bootstrap alongside the PowerShell pin.
  $childSha=[string]$p.OneShotProcessSha256
  if($childSha -cnotmatch '^[a-f0-9]{64}$'){return $null}
  $child=Get-OtaSafeAbsoluteFile (Join-Path $root 'ota\Invoke-DesktopAgentOtaOneShotProcess.ps1')
  $ps=Get-OtaSafeAbsoluteFile $p.PowerShell
  $psSha=[string]$p.PowerShellSha256
  if([IO.Path]::GetFileName($ps) -ine 'pwsh.exe' -or $psSha -cnotmatch '^[a-f0-9]{64}$' -or
     (Get-FileHash -LiteralPath $ps -Algorithm SHA256).Hash.ToLowerInvariant() -cne $psSha -or
     (Get-FileHash -LiteralPath $child -Algorithm SHA256).Hash.ToLowerInvariant() -cne $childSha){return $null}
  $readPath=Get-Command Get-OtaSafeAbsoluteFile -CommandType Function -ErrorAction Stop
  $readPreview=Get-Command Read-OtaPreviewMachineCredential -CommandType Function -ErrorAction Stop
  $send={
   param([string]$Route,[hashtable]$Body)
   if($Route -cnotin '/api/desktop-agent/ota','/api/desktop-agent/ota/enroll'){throw 'OTA_ROUTE'}
   if((& $readPath $tokenPath) -ine $tokenPath -or (Get-Item -LiteralPath $tokenPath).Length -gt 8192){throw 'OTA_TOKEN_PATH'}
   $secure=([IO.File]::ReadAllText($tokenPath)).Trim()|ConvertTo-SecureString
   $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
   try{
    $token=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    if($token -cnotmatch '^[a-f0-9]{64}$'){throw 'OTA_TOKEN_SHAPE'}
    $handler=[Net.Http.HttpClientHandler]::new()
    $handler.AllowAutoRedirect=$false
    $http=[Net.Http.HttpClient]::new($handler)
    $cts=[Threading.CancellationTokenSource]::new(5000)
    try{
     $req=[Net.Http.HttpRequestMessage]::new([Net.Http.HttpMethod]::Post,[uri]($origin+$Route))
     try{
      $req.Headers.Authorization=[Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer',$token)
      $oidc=& $readPreview $p
      if($oidc){[void]$req.Headers.TryAddWithoutValidation('x-vercel-trusted-oidc-idp-token',$oidc)}
      $payload=ConvertTo-Json -InputObject $Body -Depth 6 -Compress
      if($payload.Length -gt 8192){throw 'OTA_BODY_SIZE'}
      $req.Content=[Net.Http.StringContent]::new($payload,[Text.Encoding]::UTF8,'application/json')
      $res=$http.Send($req,[Net.Http.HttpCompletionOption]::ResponseHeadersRead,$cts.Token)
      try{
       if([int]$res.StatusCode -ne 200 -or $res.Content.Headers.ContentType.MediaType -cne 'application/json'){throw 'OTA_RESPONSE'}
       $stream=$res.Content.ReadAsStream($cts.Token)
       $dest=[IO.MemoryStream]::new()
       try{
        $buf=[byte[]]::new(1024)
        while(($n=$stream.ReadAsync($buf,0,$buf.Length,$cts.Token).GetAwaiter().GetResult()) -gt 0){
         if($dest.Length+$n -gt 8192){throw 'OTA_RESPONSE_SIZE'}
         $dest.Write($buf,0,$n)
        }
        [Text.UTF8Encoding]::new($false,$true).GetString($dest.ToArray())|ConvertFrom-Json -AsHashtable -Depth 6
       }finally{$dest.Dispose();$stream.Dispose()}
      }finally{$res.Dispose()}
     }finally{$req.Dispose()}
    }finally{$http.Dispose();$cts.Dispose();$token=$null}
   }finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr);$secure.Dispose()}
  }.GetNewClosure()
  $observe={
   param($context)
   # Caller reaches this only after a successful heartbeat for the pinned device.
   $o=& $observeSigned $context
   if($o){$o+@{healthy=$true}}
  }.GetNewClosure()
  $attempt=[hashtable]::Synchronized(@{Process=$null;Yielded=$false})
  $startOnce={
   param($context,[guid]$target,[guid]$release)
   if($target -eq [guid]::Empty -or $release -eq [guid]::Empty -or $attempt.Yielded -or
     (Test-Path -LiteralPath (Join-Path $root 'pause-agent.flag'))){return}
   if($attempt.Process){
    if(-not $attempt.Process.HasExited){return}
    $attempt.Process.Dispose();$attempt.Process=$null
   }
   if((& $readPath $child) -ine $child -or (& $readPath $ps) -ine $ps -or
      (Get-FileHash -LiteralPath $child -Algorithm SHA256).Hash.ToLowerInvariant() -cne $childSha -or
      (Get-FileHash -LiteralPath $ps -Algorithm SHA256).Hash.ToLowerInvariant() -cne $psSha){return}
   $baseline=& $observeSigned $context
   if(-not $baseline){return}
   $nonce=[guid]::NewGuid().ToString('N')
   $info=[Diagnostics.ProcessStartInfo]::new($ps)
   $info.UseShellExecute=$false;$info.CreateNoWindow=$true;$info.RedirectStandardOutput=$true
   foreach($arg in @('-NoLogo','-NoProfile','-NonInteractive','-File',$child,
     '-LocalProfilePath',$pf,'-TargetId',$target.ToString(),'-ReleaseId',$release.ToString(),
     '-BaselineStartId',$baseline.startId,'-OwnerPid',"$PID",'-LocalNonce',$nonce)){[void]$info.ArgumentList.Add($arg)}
   $proc=[Diagnostics.Process]::Start($info)
   if(-not $proc){return}
   $attempt.Process=$proc
   # A trusted child writes only this exact local acknowledgment, after verified server arm,
   # then waits for this worker to release its mutex. It owns durable ambiguous-arm recovery.
   $expected="ARMED:$nonce"
   $buf=[char[]]::new($expected.Length+1)
   $read=0
   $timeout=[Threading.CancellationTokenSource]::new(120000)
   try{
    while($read -lt $buf.Length){
     $count=$proc.StandardOutput.ReadAsync([Memory[char]]::new($buf,$read,$buf.Length-$read),$timeout.Token).AsTask().GetAwaiter().GetResult()
     if($count -eq 0){return}
     $read+=$count
    }
    if((-join $buf) -cne ($expected+[char]10) -or $proc.HasExited){return}
    $attempt.Yielded=$true
    'HANDOFF_ACCEPTED'
   }finally{$timeout.Dispose()}
  }.GetNewClosure()
  @{Send=$send;Observe=$observe;StartOnce=$startOnce}
 }catch{return $null}
}
