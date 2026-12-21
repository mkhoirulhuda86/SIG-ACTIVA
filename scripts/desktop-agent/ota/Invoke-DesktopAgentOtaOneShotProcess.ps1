#Requires -Version 7.2
[CmdletBinding()]
param(
 [Parameter(Mandatory)][string]$LocalProfilePath,
 [Parameter(Mandatory)][guid]$TargetId,
 [Parameter(Mandatory)][guid]$ReleaseId,
 [Parameter(Mandatory)][guid]$BaselineStartId,
 [Parameter(Mandatory)][ValidateRange(1,2147483647)][int]$OwnerPid,
 [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{32}$')][string]$LocalNonce,
 [switch]$RpcMode
)
$ErrorActionPreference='Stop'
if(-not [OperatingSystem]::IsWindows() -or $TargetId -eq [guid]::Empty -or
   $ReleaseId -eq [guid]::Empty -or $BaselineStartId -eq [guid]::Empty){throw 'OTA_WINDOWS_HANDOFF_REQUIRED'}
. (Join-Path $PSScriptRoot 'Verify-DesktopAgentPackage.ps1')
. (Join-Path $PSScriptRoot 'Invoke-DesktopAgentActivation.ps1')
. (Join-Path $PSScriptRoot 'NativeLauncher.ps1')
. (Join-Path $PSScriptRoot 'FinishProof.ps1')
. (Join-Path $PSScriptRoot 'Start-DesktopAgentOtaReplacement.ps1')

function Assert-Pin([string]$Path,[string]$Hash){
 $p=Get-OtaSafeAbsoluteFile $Path
 if($Hash -cnotmatch '^[a-f0-9]{64}$' -or (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant() -cne $Hash){throw 'OTA_EXECUTABLE_PIN'}
 $p
}
$pf=Get-OtaSafeAbsoluteFile $LocalProfilePath
if((Get-Item -LiteralPath $pf).Length -gt 65536){throw 'OTA_PROFILE_SIZE'}
$cfg=Read-OtaState $pf
$root=[IO.Path]::GetFullPath($cfg.Root)
$runtime=[IO.Path]::GetFullPath($cfg.RuntimeRoot)
$slots=Join-Path $root 'slots'
$inbox=Join-Path $root 'inbox'
foreach($d in @($root,$runtime,$slots,$inbox)){Assert-OtaLocalDirectory $d}
if(-not (Test-OtaChannelOrigin $cfg.ExpectedChannel $cfg.Origin) -or $cfg.PinnedOrigin -cne $cfg.Origin -or
    $cfg.InstallId -cnotmatch '^[a-f0-9]{32}$' -or
   $root -ine (Join-Path ([IO.Path]::GetDirectoryName($runtime)) ('DesktopAgentOta-'+$cfg.ExpectedChannel+'-'+$cfg.InstallId)) -or
   $pf -ine (Join-Path $root 'ota-profile.json') -or $PSScriptRoot -ine (Join-Path $runtime 'ota')){
 throw 'OTA_PROFILE_SCOPE'
}
[void](Assert-Pin $PSCommandPath $cfg.OneShotProcessSha256)
. (Assert-Pin (Join-Path $PSScriptRoot 'Assert-OtaPilotDeltaPlan.ps1') $cfg.DeltaPlanScriptSha256)
$deltaPlans=Join-Path $root 'delta-plans'
Assert-OtaLocalDirectory $deltaPlans
$node=Assert-Pin $cfg.Node $cfg.NodeSha256
$driver=Assert-Pin (Join-Path $PSScriptRoot 'Invoke-DesktopAgentOtaOneShot.mjs') $cfg.OneShotDriverSha256
if([IO.Path]::GetFileName($node) -ine 'node.exe'){throw 'OTA_NODE_SCOPE'}
if(-not $RpcMode){
 $psi=[Diagnostics.ProcessStartInfo]::new($node)
 $psi.UseShellExecute=$false
 $psi.CreateNoWindow=$true
 $psi.WorkingDirectory=$PSScriptRoot
 foreach($k in @('NODE_OPTIONS','NODE_PATH','NODE_EXTRA_CA_CERTS','NODE_TLS_REJECT_UNAUTHORIZED','NODE_V8_COVERAGE')){
  [void]$psi.Environment.Remove($k)
 }
 foreach($arg in @($driver,$pf,$TargetId.ToString(),$ReleaseId.ToString(),$BaselineStartId.ToString(),"$OwnerPid",$LocalNonce)){
  [void]$psi.ArgumentList.Add($arg)
 }
 $p=[Diagnostics.Process]::Start($psi)
 try{$p.WaitForExit();exit $p.ExitCode}finally{$p.Dispose()}
}

# Keep a handle to the exact process and never stop it forcibly.
$owner=[Diagnostics.Process]::GetProcessById($OwnerPid)
$null=$owner.Handle
$ps=Assert-Pin $cfg.PowerShell $cfg.PowerShellSha256
if($owner.SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId -or $owner.MainModule.FileName -ine $ps){throw 'OTA_OWNER_SCOPE'}
$current=Read-OtaState (Join-Path $root 'current.json')
Assert-OtaSlotIdentity $current $slots
$before=@{startId=$BaselineStartId.ToString();sequence=[long]$current.sequence;version=$current.version;packageSha256=$current.packageSha256;healthy=$true}
$keyHandle=[Security.Cryptography.CngKey]::Open($cfg.DeviceCngKeyName,[Security.Cryptography.CngProvider]::MicrosoftSoftwareKeyStorageProvider)
$key=[Security.Cryptography.ECDsaCng]::new($keyHandle)
$guard=[Threading.Mutex]::new($false,('Local\SIGActiva-OtaOnce-'+$cfg.InstallId))
$held=$false;$stage=$null;$observed=$null
$seals=@{}
foreach($path in @($cfg.PairingTokenFile,$cfg.SapProfile)){
 $p=Get-OtaSafeAbsoluteFile $path
 if([IO.Path]::GetDirectoryName($p) -ine $runtime){throw 'OTA_PROFILE_FILE_SCOPE'}
 $seals[$p]=(Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash
}
function Test-OwnerReady {
 -not $owner.HasExited -and -not (Test-Path -LiteralPath (Join-Path $runtime 'pause-agent.flag'))
}
try{
 while($null -ne ($line=[Console]::ReadLine())){
  $id=$null
  try{
   if($line.Length -gt 131072){throw 'OTA_RPC_SIZE'}
   $x=ConvertFrom-Json $line -AsHashtable -Depth 12
   $id=$x.id;$a=$x.args
   if($id -cnotmatch '^[a-f0-9-]{36}$'){throw 'OTA_RPC_ID'}
   switch -CaseSensitive ($x.action){
    'readPreviewOidc' {$v=Read-OtaPreviewMachineCredential $cfg}
    'readDeviceToken' {
     $p=Get-OtaSafeAbsoluteFile $cfg.PairingTokenFile
     if((Get-Item -LiteralPath $p).Length -gt 8192){throw 'OTA_TOKEN_SIZE'}
     $s=([IO.File]::ReadAllText($p)).Trim() | ConvertTo-SecureString
     $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
     try{$v=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr);$s.Dispose()}
     if($v -cnotmatch '^[a-f0-9]{64}$'){throw 'OTA_TOKEN_SHAPE'}
    }
    'observe' {$v=if($observed){$observed}elseif(Test-OwnerReady){$before}}
    'signBaseline' {
     if(-not (Test-OwnerReady) -or $a.action -cne 'heartbeat' -or $a.protocol -ne 1 -or $a.healthy -ne $true -or
       $a.startId -cne $before.startId -or $a.sequence -ne $before.sequence -or $a.packageSha256 -cne $before.packageSha256 -or
       $a.restartNonce -cnotmatch '^[A-Za-z0-9_-]{43}$'){throw 'OTA_BASELINE_SCOPE'}
     $msg=@('sigactiva-ota-process-proof-v1',$cfg.DeviceId,'baseline',1,'heartbeat',$before.startId,[long]$before.sequence,$before.packageSha256,$true,$null,$null,$null,$a.restartNonce,$null)
     $sig=$key.SignData([Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $msg -Compress)),[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.DSASignatureFormat]::IeeeP1363FixedFieldConcatenation)
     $v=[Convert]::ToBase64String($sig).TrimEnd('=').Replace('+','-').Replace('/','_')
    }
    'reserve' {
     if($stage){
      Assert-OtaProductionDeltaPlan -Profile $cfg -RuntimeRoot $runtime -Inbox $deltaPlans -PlanId $stage.Meta.manifestSha256 -VerifiedRunnerSha $stage.RunnerSha -ExpectedManifestHash $stage.Meta.manifestSha256 -Current $current -ManifestBytes $stage.Args.ManifestBytes
     }
     $v=$false
     if(-not $held -and (Test-OwnerReady)){
      try{$held=$guard.WaitOne(0)}catch [Threading.AbandonedMutexException]{$guard.ReleaseMutex();throw 'OTA_RECOVERY_REQUIRED'}
      $v=$held
     }
    }
    'release' {if($held){$guard.ReleaseMutex();$held=$false};$v=$true}
    'stage' {
     if($held -or -not (Test-OwnerReady) -or $a.spoolId -cnotmatch '^[a-f0-9]{32}$'){throw 'OTA_STAGE_SCOPE'}
     $m=$a.release
     $highest=[long]$before.sequence
     $priorPath=Join-Path $root 'activation.json'
     if([IO.File]::Exists($priorPath)){
      $prior=Read-OtaState (Get-OtaSafeAbsoluteFile $priorPath)
      if($prior.status -cnotin 'HEALTHY','ROLLED_BACK' -or $prior.highWater -isnot [long] -or $prior.highWater -lt $highest){throw 'OTA_RECOVERY_REQUIRED'}
      $highest=$prior.highWater
     }
     if($m.releaseId -cne $ReleaseId.ToString() -or $m.targetId -cne $TargetId.ToString()){throw 'OTA_STAGE_ASSIGNMENT'}
     $zip=Get-OtaSafeAbsoluteFile (Join-Path $inbox ($a.spoolId+'.zip'))
     $mf=Get-OtaSafeAbsoluteFile (Join-Path $inbox ($a.spoolId+'.manifest.json'))
     $sf=Get-OtaSafeAbsoluteFile (Join-Path $inbox ($a.spoolId+'.manifest.sig'))
     if((Get-Item -LiteralPath $zip).Length -gt 8388608 -or (Get-Item -LiteralPath $mf).Length -gt 65536 -or (Get-Item -LiteralPath $sf).Length -gt 1024){throw 'OTA_SPOOL_SIZE'}
     $verify=@{ManifestBytes=[IO.File]::ReadAllBytes($mf);SignatureBytes=[IO.File]::ReadAllBytes($sf);
      LocalTrustedKeyModulusBase64=$cfg.PublisherModulus;LocalTrustedKeyExponentBase64=$cfg.PublisherExponent
      ExpectedReleaseId=$ReleaseId;ExpectedSequence=[long]$m.sequence;ExpectedVersion=$m.version
      ExpectedManifestSha256=$m.manifestSha256;LocalPackagePath=$zip;LocalStagingRoot=$slots
      LastInstalledSequence=$highest;ExpectedChannel=$cfg.ExpectedChannel}
     $result=Test-DesktopAgentOtaPackage @verify
     if($result.status -cne 'STAGED'){throw 'OTA_STAGE_UNVERIFIED'}
     try{
      Assert-OtaProductionDeltaPlan -Profile $cfg -RuntimeRoot $runtime -Inbox $deltaPlans -PlanId $m.manifestSha256 -VerifiedRunnerSha $result.RunnerSha256 -ExpectedManifestHash $m.manifestSha256 -Current $current -ManifestBytes $verify.ManifestBytes
      Save-OtaVerifiedManifest $root $verify.ExpectedManifestSha256 $verify.ManifestBytes $verify.SignatureBytes
     }finally{
      $candidate=[IO.Path]::GetFullPath($result.path)
      if([IO.Path]::GetDirectoryName($candidate) -ieq $slots -and [IO.Path]::GetFileName($candidate) -cmatch '^[a-f0-9]{32}$'){
       Assert-OtaLocalDirectory $candidate;[IO.Directory]::Delete($candidate,$true)
      }
     }
     $stage=@{Args=$verify;Meta=$m;RunnerSha=$result.RunnerSha256}
     $v=@{status=$result.status;releaseId=$result.releaseId;version=$result.version;sequence=$result.sequence;manifestSha256=$result.manifestSha256}
    }
    'activate' {
     $m=$a.prepared;$old=$a.before
     if(-not $held -or -not $stage -or $old.startId -cne $before.startId -or $old.sequence -ne $before.sequence -or
        $old.packageSha256 -cne $before.packageSha256 -or $old.version -cne $before.version -or
        $a.restartNonce -cnotmatch '^[a-f0-9]{64}$'){throw 'OTA_ACTIVATE_SCOPE'}
     foreach($k in @('targetId','releaseId','sequence','version','manifestSha256','packageSha256','generation','attempt')){
      if($m[$k] -cne $stage.Meta[$k]){throw 'OTA_STAGE_MISMATCH'}
     }
     $journal=Get-OtaSafeAbsoluteFile (Join-Path $root 'supervisor-journal.json')
     if((Get-Item -LiteralPath $journal).Length -gt 65536){throw 'OTA_ARM_JOURNAL_SIZE'}
     $arm=Read-OtaState $journal
     if($arm.phase -cne 'ARMED' -or $arm.restartNonce -cne $a.restartNonce -or
        $arm.before.startId -cne $before.startId -or $arm.before.sequence -ne $before.sequence -or
        $arm.before.packageSha256 -cne $before.packageSha256 -or $arm.before.version -cne $before.version){throw 'OTA_ARM_UNCONFIRMED'}
     foreach($k in @('targetId','releaseId','sequence','version','manifestSha256','packageSha256','generation','attempt')){
      if($arm.prepared[$k] -cne $m[$k]){throw 'OTA_ARM_MISMATCH'}
     }
     # Only the pinned Node driver calls activate, after confirmed and durably journaled server arm.
     # The Desktop Agent sees ARMED on the inherited pipe before this RPC and exits voluntarily.
     if(-not $owner.WaitForExit(20000)){throw 'OTA_OWNER_DID_NOT_YIELD'}
     $mb=[Threading.Mutex]::new($false,'Local\SIGActiva-DesktopAgent-Worker')
     try{
      try{$idle=$mb.WaitOne(0)}catch [Threading.AbandonedMutexException]{$idle=$true}
      if(-not $idle){throw 'OTA_WORKER_STILL_ACTIVE'}
      $mb.ReleaseMutex()
     }finally{$mb.Dispose()}
     $context=@{DeviceId=$cfg.DeviceId;TargetId=$m.targetId;Generation=$m.generation;Attempt=$m.attempt
      BaselineStartId=$before.startId;BeforeSequence=$before.sequence;BeforeDigest=$before.packageSha256
      NextSequence=$m.sequence;NextDigest=$m.packageSha256;RestartNonce=$a.restartNonce}
     $bridge=New-DesktopAgentOtaReplacementBridge -Config $cfg -DeviceKey $key -FinishContext $context
     $instance=@{Worker=$null}
     $launch={
      param($slotRoot,$slot,$challenge)
      foreach($file in $seals.Keys){
       if((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -cne $seals[$file]){throw 'OTA_PROFILE_CHANGED'}
      }
      $instance.Worker=& $bridge.LaunchLocal $slotRoot $slot $challenge
      $instance.Worker
     }.GetNewClosure()
     $stop={
      if($instance.Worker){
       if(-not (Request-OtaWindowsWorkerStop -Worker $instance.Worker)){return $false}
       $instance.Worker=$null
      }
      return $owner.HasExited
     }.GetNewClosure()
     $r=Invoke-DesktopAgentOtaActivation -LocalStateRoot $root -PackageVerifierArguments $stage.Args -AcquireLocalIdleReservation { [IO.MemoryStream]::new() } -StopLocal $stop -LaunchLocal $launch -CheckLocal $bridge.CheckLocal
     $observed=$bridge.Receipt.Observation
     $v=@{status=$r.status;observed=$observed;proof=$bridge.Receipt.Proof}
     # Persist the worker-signed receipt before returning over the child pipe.
     # A successor can finish the same attempt without repeating activation.
     if($r.status -cin 'HEALTHY','ROLLED_BACK' -and $observed.healthy -eq $true -and
        $v.proof -cmatch '^[A-Za-z0-9_-]{86}$'){
      $arm.phase='RESULT'
      $arm.result=$v
      Write-OtaState $journal $arm
     }
    }
    # An interrupted, armed attempt requires explicit recovery. Never replay execution.
    'recover' {$v=@{status='RECOVERY_REQUIRED'}}
    default {throw 'OTA_UNKNOWN_ACTION'}
   }
   [Console]::WriteLine((ConvertTo-Json -InputObject @{id=$id;ok=$true;value=$v} -Compress -Depth 10))
   $v=$null
  }catch{[Console]::WriteLine((ConvertTo-Json -InputObject @{id=$id;ok=$false;error='OTA_HOST_REJECTED'} -Compress))}
 }
}finally{
 if($held){$guard.ReleaseMutex()}
 $guard.Dispose();$key.Dispose();$keyHandle.Dispose();$owner.Dispose()
}
