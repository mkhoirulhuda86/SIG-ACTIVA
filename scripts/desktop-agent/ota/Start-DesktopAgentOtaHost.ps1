param([Parameter(Mandatory)][string]$LocalProfilePath)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'Verify-DesktopAgentPackage.ps1')
. (Join-Path $PSScriptRoot 'Invoke-DesktopAgentActivation.ps1')
. (Join-Path $PSScriptRoot 'NativeLauncher.ps1')
. (Join-Path $PSScriptRoot 'NativeActivationBridge.ps1')
. (Join-Path $PSScriptRoot 'ReceiveWorkerProbe.ps1')
. (Join-Path $PSScriptRoot 'FinishProof.ps1')
$cfg=Get-Content -LiteralPath $LocalProfilePath -Raw | ConvertFrom-Json -AsHashtable
if($cfg.Origin -cne $cfg.PinnedOrigin -or $cfg.ExpectedChannel -cnotin 'staging','production'){throw 'OTA_SCOPE'}
$root=(Get-Item -LiteralPath $cfg.Root).FullName
if($root -ceq (Get-Item -LiteralPath $cfg.RuntimeRoot).FullName){throw 'OTA_ROOT_SCOPE'}
$slots=Join-Path $root 'slots';$inbox=Join-Path $root 'inbox';$pointer=Join-Path $root 'current.json'
foreach($d in @($root,$slots,$inbox)){Assert-OtaLocalDirectory $d}
$keyHandle=[Security.Cryptography.CngKey]::Open($cfg.DeviceCngKeyName,[Security.Cryptography.CngProvider]::MicrosoftSoftwareKeyStorageProvider)
$key=[Security.Cryptography.ECDsaCng]::new($keyHandle)
$state=@{Worker=$null;Observation=$null;Held=$false;Stage=$null}
function Current-Observation {
 if(-not $state.Worker -or $state.Worker.Process.HasExited -or -not $state.Observation){return $null}
 $j=Get-Content -LiteralPath $cfg.RuntimeStatusPath -Raw | ConvertFrom-Json -AsHashtable -DateKind String
 $stamp=if($j.otaLastContactUtc){$j.otaLastContactUtc}elseif($j.state -cin @('READY','WAITING_LOGIN')){$j.lastContactUtc}else{$null}
 $ts=[DateTimeOffset]::MinValue
 if(-not [DateTimeOffset]::TryParse($stamp,[ref]$ts) -or ([DateTimeOffset]::UtcNow-$ts).TotalSeconds -gt 25 -or $ts -gt [DateTimeOffset]::UtcNow.AddSeconds(2)){return $null}
 $state.Observation
}
# The first start is allowed only after the installer has quiesced legacy startup and established
# its exact signed rollback seed. Check the shared worker mutex before starting.
$mb=[Threading.Mutex]::new($false,'Local\SIGActiva-DesktopAgent-Worker')
try{if(-not $mb.WaitOne(0)){throw 'LEGACY_WORKER_PRESENT'};$mb.ReleaseMutex()}finally{$mb.Dispose()}
$current=Read-OtaState $pointer
Assert-OtaSlotIdentity $current $slots
$runner=Join-Path (Get-OtaSlot $slots $current.slot) 'Run-DesktopAgent.ps1'
if($cfg.EnrollmentStartId -cnotmatch '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$' -or $cfg.EnrollmentStartId -ceq [guid]::Empty.ToString()){throw 'OTA_FIRST_ENROLLMENT_PIN'}
# A one-use server enrollment boot ID is never reused after a process restart.
$one=Join-Path $root ('enrollment-used-'+$cfg.InstallId)
$startupBoot=$null
if(Test-Path -LiteralPath (Join-Path $root 'supervisor-journal.json')){throw 'OTA_RECOVERY_REQUIRED'}
if(-not (Test-Path -LiteralPath $one)){
 $receipt=[IO.File]::Open($one,[IO.FileMode]::CreateNew)
 try{$receipt.Flush($true)}finally{$receipt.Dispose()}
 $startupBoot=$cfg.EnrollmentStartId
}
$state.Worker=Start-OtaWindowsWorker -EnrollmentStartId $startupBoot -Config $cfg -Slot @{Runner=$runner;RunnerSha256=$current.runnerSha256;Sequence=$current.sequence;PackageSha256=$current.packageSha256}
$state.Worker | Add-Member -NotePropertyName Version -NotePropertyValue $current.version
$state.Observation=Receive-OtaWorkerStartupObservation -Worker $state.Worker -DeadlineMs 5000
try{
 while($null -ne ($line=[Console]::ReadLine())){
  $id=$null;$exit=$false
  try{
   if($line.Length -gt 131072){throw 'OTA_RPC_SIZE'}
   $x=ConvertFrom-Json $line -AsHashtable -Depth 12 -DateKind String
   $id=$x.id;$a=$x.args
   switch -CaseSensitive ($x.action){
    'readDeviceToken' {
     $path=Get-OtaSafeAbsoluteFile $cfg.PairingTokenFile
     $secret=(Get-Content -LiteralPath $path -Raw).Trim() | ConvertTo-SecureString
     $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
     try{$v=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr);$secret.Dispose()}
     if($v -cnotmatch '^[a-f0-9]{64}$'){throw 'OTA_TOKEN_SHAPE'}
    }
    'readPreviewOidc' {
     $v=$null
     if($cfg.ExpectedChannel -ceq 'staging' -and $cfg.PreviewOidcFile){
      $file=Get-OtaSafeAbsoluteFile $cfg.PreviewOidcFile
      if((Get-Item -LiteralPath $file).Length -gt 8192){throw 'OTA_OIDC_SIZE'}
      $v=[IO.File]::ReadAllText($file).Trim()
      if($v -cnotmatch '^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'){throw 'OTA_OIDC_SHAPE'}
     }
    }
    'enrollmentPublicKey' {
     $v=[Convert]::ToBase64String($key.ExportSubjectPublicKeyInfo()).TrimEnd('=').Replace('+','-').Replace('/','_')
    }
    'signEnrollment' {
     $obs=Current-Observation
     if(-not $obs -or -not $cfg.SeedReleaseId -or $a.releaseId -cne $cfg.SeedReleaseId -or
        $a.startId -cne $obs.startId -or $a.sequence -ne $obs.sequence -or $a.packageSha256 -cne $obs.packageSha256 -or
        $a.nonce -cnotmatch '^[A-Za-z0-9_-]{43}$'){throw 'OTA_ENROLLMENT_SCOPE'}
     $spki=$key.ExportSubjectPublicKeyInfo()
     $pin=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($spki)).ToLowerInvariant()
     $argsToSign=@('sigactiva-ota-paired-enrollment-v1',$cfg.DeviceId,$cfg.ExpectedChannel,$a.releaseId,[long]$a.sequence,$a.packageSha256,$a.startId,$pin,$a.nonce)
     $msg=[Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $argsToSign -Compress))
     $sig=$key.SignData($msg,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.DSASignatureFormat]::IeeeP1363FixedFieldConcatenation)
     $v=[Convert]::ToBase64String($sig).TrimEnd('=').Replace('+','-').Replace('/','_')
    }
    'observe' {$v=Current-Observation}
    'pausedOrStopped' {$v=($state.Worker.Process.HasExited -and (Test-Path -LiteralPath (Join-Path $cfg.RuntimeRoot 'pause-agent.flag')))}
    'reserve' {$v=(-not $state.Held -and $null -ne (Current-Observation));if($v){$state.Held=$true}}
    'release' {$state.Held=$false;$v=$true}
    'signBaseline' {
     $live=Current-Observation
     if(-not $live -or $a.action -cne 'heartbeat' -or $a.protocol -ne 1 -or $a.healthy -ne $true -or
      $a.startId -cne $live.startId -or $a.sequence -ne $live.sequence -or $a.packageSha256 -cne $live.packageSha256 -or $a.restartNonce -cnotmatch '^[A-Za-z0-9_-]{43}$'){throw 'OTA_BASELINE_SCOPE'}
     $b=@('sigactiva-ota-process-proof-v1',$cfg.DeviceId,'baseline',1,'heartbeat',$a.startId,[long]$a.sequence,$a.packageSha256,$true,$null,$null,$null,$a.restartNonce,$null)
     $sig=$key.SignData([Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $b -Compress)),[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.DSASignatureFormat]::IeeeP1363FixedFieldConcatenation)
     $v=[Convert]::ToBase64String($sig).TrimEnd('=').Replace('+','-').Replace('/','_')
    }
    'stage' {
     if($state.Held){throw 'OTA_STAGE_WHILE_HELD'}
     if($a.spoolId -cnotmatch '^[a-f0-9]{32}$'){throw 'OTA_SPOOL_ID'}
     $f=Get-OtaSafeAbsoluteFile (Join-Path $inbox ($a.spoolId+'.zip'))
     $mf=Get-OtaSafeAbsoluteFile (Join-Path $inbox ($a.spoolId+'.manifest.json'))
     $sf=Get-OtaSafeAbsoluteFile (Join-Path $inbox ($a.spoolId+'.manifest.sig'))
     if((Get-Item -LiteralPath $f).Length -gt 8388608 -or (Get-Item -LiteralPath $mf).Length -gt 65536 -or (Get-Item -LiteralPath $sf).Length -gt 1024){throw 'OTA_SPOOL_SIZE'}
     $m=$a.release
     $argsForVerifier=@{ManifestBytes=[IO.File]::ReadAllBytes($mf);SignatureBytes=[IO.File]::ReadAllBytes($sf);LocalTrustedKeyModulusBase64=$cfg.PublisherModulus;LocalTrustedKeyExponentBase64=$cfg.PublisherExponent;ExpectedReleaseId=[guid]$m.releaseId;ExpectedSequence=[long]$m.sequence;ExpectedVersion=$m.version;ExpectedManifestSha256=$m.manifestSha256;LocalPackagePath=$f;LocalStagingRoot=$slots;LastInstalledSequence=[long]$state.Observation.sequence;ExpectedChannel=$cfg.ExpectedChannel}
     $r=Test-DesktopAgentOtaPackage @argsForVerifier
     $state.Stage=@{Args=$argsForVerifier;ManifestSha256=$r.manifestSha256;Zip=$f}
     $v=@{status=$r.status;releaseId=$r.releaseId;version=$r.version;sequence=$r.sequence;manifestSha256=$r.manifestSha256}
    }
    {$_ -cin 'activate','recover'} {
     if(-not $state.Held){throw 'OTA_NO_LOCAL_RESERVATION'}
     $p=$a.prepared;$before=$a.before
     if($x.action -ceq 'activate' -and (-not $state.Stage -or $state.Stage.ManifestSha256 -cne $p.manifestSha256)){throw 'OTA_STAGE_MISMATCH'}
     $ctx=@{TargetId=$p.targetId;Generation=$p.generation;Attempt=$p.attempt;BaselineStartId=$before.startId;BeforeSequence=$before.sequence;BeforeDigest=$before.packageSha256;NextSequence=$p.sequence;NextDigest=$p.packageSha256;RestartNonce=$a.restartNonce}
     $packageArgs=if($x.action -ceq 'activate'){$state.Stage.Args}else{$null}
     $v=Invoke-OtaNativeActivation -Config $cfg -Context $ctx -PackageArgs $packageArgs -DeviceKey $key -State $state -IdleReservation {if($state.Held){[IO.MemoryStream]::new()}}
     $state.Observation=if($v.observed){$v.observed}else{$null}
    }
    'shutdown' {$v=Request-OtaWindowsWorkerStop -Worker $state.Worker;$exit=$v}
    default {throw 'OTA_UNKNOWN_ACTION'}
   }
   [Console]::WriteLine((ConvertTo-Json -InputObject @{id=$id;ok=$true;value=$v} -Compress -Depth 10))
  }catch{[Console]::WriteLine((ConvertTo-Json -InputObject @{id=$id;ok=$false;error='OTA_HOST_REJECTED'} -Compress))}
  if($exit){break}
 }
}finally{$key.Dispose();$keyHandle.Dispose()}
