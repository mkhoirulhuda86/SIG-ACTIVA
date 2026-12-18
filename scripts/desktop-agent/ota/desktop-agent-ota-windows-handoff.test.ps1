#Requires -Version 7.2
param([string]$SourceRoot=$PSScriptRoot)
$ErrorActionPreference='Stop'
. (Join-Path $SourceRoot 'Invoke-DesktopAgentOtaOnce.ps1')
. (Join-Path $SourceRoot 'Invoke-DesktopAgentOtaHeartbeat.ps1')
function Check([bool]$Ok,[string]$Why){if(-not $Ok){throw "Assertion failed: $Why"}}
function Run-Fixture([string]$Scenario,[string]$Channel) {
 $fs=Join-Path ([IO.Path]::GetTempPath()) ('sig-ota-fixture-'+[guid]::NewGuid().ToString('N'))
 $ota=Join-Path $fs 'ota'; $runtime=Join-Path $fs 'runtime'
 $spool='c'*32;$old='a'*32;$new='b'*32
 foreach($x in @($runtime,"$ota/inbox","$ota/slots/$old","$ota/slots/$new")){[void][IO.Directory]::CreateDirectory($x)}
 try{
  $token=Join-Path $runtime 'pair.dpapi'; $sap=Join-Path $runtime 'sap-profile.json'
  [IO.File]::WriteAllBytes($token,[byte[]](0,255,42,2)); [IO.File]::WriteAllText($sap,'{}')
  $oldHash=(Get-FileHash -LiteralPath $token -Algorithm SHA256).Hash
  $cur=@{slot=$old;version='1.0.0';sequence=[long]1;manifestSha256='a'*64;packageSha256='a'*64;runnerSha256='a'*64}
  Write-OtaState (Join-Path $ota 'current.json') $cur
  $origin=if($Channel -ceq 'production'){'https://sigactiva.vercel.app'}else{'https://sig-activa-a1b2c3d4e-hudas-projects-b6a5213c.vercel.app'}
  $profile=@{Root=$ota;RuntimeRoot=$runtime;ExpectedChannel=$Channel;Origin=$origin;PinnedOrigin=$origin;PairingTokenFile=$token;SapProfile=$sap;PublisherModulus='fixture';PublisherExponent='fixture'}
  $release=[guid]::NewGuid();$generation=[guid]::NewGuid();$target=[guid]::NewGuid()
  [IO.File]::WriteAllBytes("$ota/inbox/$spool.zip",[byte[]](1))
  [IO.File]::WriteAllBytes("$ota/inbox/$spool.manifest.sig",[byte[]]::new(384))
  [IO.File]::WriteAllText("$ota/inbox/$spool.manifest.json",'{}')
  $manifestDigest=(Get-FileHash -LiteralPath "$ota/inbox/$spool.manifest.json" -Algorithm SHA256).Hash.ToLowerInvariant()
  $events=[Collections.Generic.List[string]]::new()
  function Test-DesktopAgentOtaPackage {
    $events.Add('verify')
    if($Scenario -eq 'untrusted'){throw 'TEST_UNTRUSTED_PACKAGE'}
    @{status='STAGED';path="$ota/slots/$new";version='1.0.1';sequence=[long]2;manifestSha256=$manifestDigest;PackageSha256='b'*64;RunnerSha256='b'*64;releaseId=$release.ToString()}
  }
  $argsOnce=@{
   Profile=$profile;TargetId=$target;ReleaseId=$release;Generation=$generation;Sequence=[long]2;Version='1.0.1';SpoolId=$spool;ManifestSha256=$manifestDigest
   ReserveLocalIdle={param($assignment)$events.Add('reserve');[IO.MemoryStream]::new()}
   ConfirmServerArm={param($assignment,$current)$events.Add('arm');$Scenario -ne 'denied'}
   StopLocal={param($assignment)$events.Add('stop');$true}
   StartAgent={param($slotRoot,$slot,$nonce)
      $events.Add("start-$($slot.version)")
      if((Get-FileHash -LiteralPath $token -Algorithm SHA256).Hash -cne $oldHash){throw 'Pairing bytes changed before restart'}
      @{Slot=$slot;Nonce=$nonce}
   }
   CheckAgentHealth={param($instance,$nonce)
     $events.Add("check-$($instance.Slot.version)")
     @{challenge=$nonce;version=$instance.Slot.version;manifestSha256=$instance.Slot.manifestSha256;ready=($Scenario -ne 'rollback' -or $instance.Slot.version -eq '1.0.0')}
   }
   FinishExactAttempt={param($assignment,$result)
     $events.Add("finish-$($result.status)")
     if($result.status -eq 'ROLLED_BACK'){'ROLLED_BACK'}else{'SUCCEEDED'}
   }
  }
  foreach($key in 'ReserveLocalIdle','ConfirmServerArm','StopLocal','StartAgent','CheckAgentHealth','FinishExactAttempt'){$argsOnce[$key]=$argsOnce[$key].GetNewClosure()}
  $result=& {try{Invoke-DesktopAgentOtaOnce @argsOnce}catch{if($Scenario -notin 'untrusted','denied'){throw};$null}}
  $state=Read-OtaState (Join-Path $ota 'current.json')
  Check ((Get-FileHash -LiteralPath $token -Algorithm SHA256).Hash -ceq $oldHash) 'pairing bytes unchanged'
  Check ($events.Contains('verify')) 'fixture actually reaches verifier'
  if($Scenario -in 'untrusted','denied') {
   Check (-not $events.Contains('stop')) 'no stop on failed verification or denied arm'
   Check ($state.slot -ceq $old) 'no pointer change without verified arm'
   Check (($Scenario -eq 'denied') -eq $events.Contains('arm')) 'untrusted input never asks for arm'
  }else{
   Check (($events.IndexOf('verify') -lt $events.IndexOf('arm')) -and ($events.IndexOf('arm') -lt $events.IndexOf('stop'))) 'verify -> arm -> cooperative stop'
   Check (Test-Path -LiteralPath (Join-Path $ota "verified-manifests/$manifestDigest/manifest.sig")) 'verified sidecar persists in this channel'
   Check ($events.Contains('check-1.0.1')) 'replacement receives health check'
   if($Scenario -eq 'rollback'){
    Check ($state.slot -ceq $old) 'failed health restores previous slot'
    Check ($events.Contains('check-1.0.0')) 'rollback relaunch verified'
   }else{
    Check ($state.slot -ceq $new) 'healthy replacement becomes current'
   }
  }
  "PASS: $Channel / $Scenario"
 } finally { [IO.Directory]::Delete($fs,$true) }
}
$id=[guid]::NewGuid().ToString()
$observations=[Collections.Generic.List[string]]::new()
$ctx=@{Profile=@{DeviceId=$id;Root=(Join-Path ([IO.Path]::GetTempPath()) ('unused-ota-'+[guid]::NewGuid().ToString('N')));InstallId=[guid]::NewGuid().ToString('N')};Observe=({param($context)$observations.Add('observe')}).GetNewClosure();StartOnce=({param($context,$target,$release)$observations.Add('launch')}).GetNewClosure()}
foreach($reply in @(
 @{ok=$true;deviceId=$id},
 @{ok=$true;deviceId=$id;ota=@{protocol=1;baseline='READY';assigned=$false}},
 @{ok=$true;deviceId=$id;ota=@{protocol=1;baseline='READY';assigned=$true;targetId='invalid';releaseId=$id}},
 @{ok=$true;deviceId=([guid]::NewGuid().ToString());ota=@{protocol=1;baseline='READY';assigned=$true;targetId=$id;releaseId=$id}}
)){
 $result=Invoke-DesktopAgentOtaHeartbeat -Context $ctx -Heartbeat $reply -State READY
 Check ($null -eq $result) 'invalid, foreign, or absent assignment cannot accept handoff'
}
Check ($observations.Count -eq 0) 'unassigned or invalid hints never trigger local updater'
'PASS: absent, invalid, and foreign assignment'
foreach($channel in 'staging','production'){foreach($case in 'untrusted','denied','healthy','rollback'){Run-Fixture $case $channel}}

