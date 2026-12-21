#Requires -Version 7.2
# Internal only. All callbacks are supplied by pinned local Agent code, never by a response.
. (Join-Path $PSScriptRoot 'Verify-DesktopAgentPackage.ps1')
. (Join-Path $PSScriptRoot 'Invoke-DesktopAgentActivation.ps1')
. (Join-Path $PSScriptRoot 'NativeLauncher.ps1')
. (Join-Path $PSScriptRoot 'Assert-OtaProductionDeltaPlan.ps1')

function Invoke-DesktopAgentOtaOnce {
 [CmdletBinding()]
 param([Parameter(Mandatory)][hashtable]$Profile,
  [Parameter(Mandatory)][guid]$TargetId,[Parameter(Mandatory)][guid]$ReleaseId,[Parameter(Mandatory)][guid]$Generation,
  [Parameter(Mandatory)][long]$Sequence,[Parameter(Mandatory)][string]$Version,
  [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{32}$')][string]$SpoolId,
  [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$ManifestSha256,
  [Parameter(Mandatory)][scriptblock]$ReserveLocalIdle,[Parameter(Mandatory)][scriptblock]$ConfirmServerArm,
  [Parameter(Mandatory)][scriptblock]$StopLocal,[Parameter(Mandatory)][scriptblock]$StartAgent,
  [Parameter(Mandatory)][scriptblock]$CheckAgentHealth,[Parameter(Mandatory)][scriptblock]$FinishExactAttempt)
 $ErrorActionPreference='Stop'
 if($TargetId -eq [guid]::Empty -or $ReleaseId -eq [guid]::Empty -or $Generation -eq [guid]::Empty -or $Sequence -lt 1){throw 'OTA_ASSIGNMENT_IDENTITY'}
 if(-not (Test-OtaChannelOrigin $Profile.ExpectedChannel $Profile.Origin) -or
    $Profile.PinnedOrigin -cne $Profile.Origin){throw 'OTA_SCOPE'}
 $root=[IO.Path]::GetFullPath($Profile.Root); $runtime=[IO.Path]::GetFullPath($Profile.RuntimeRoot)
 Assert-OtaLocalDirectory $root; Assert-OtaLocalDirectory $runtime
 if($root -ieq $runtime){throw 'OTA_ROOT_SCOPE'}
 $seals=@{}
 foreach($file in @((Get-OtaSafeAbsoluteFile $Profile.PairingTokenFile),(Get-OtaSafeAbsoluteFile $Profile.SapProfile))){
  if([IO.Path]::GetDirectoryName($file) -ine $runtime){throw 'OTA_PROFILE_SCOPE'}
  $seals[$file]=(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash
 }
 $assignment=@{targetId=$TargetId.ToString();releaseId=$ReleaseId.ToString();generation=$Generation.ToString();sequence=$Sequence}
 $inbox=Join-Path $root 'inbox'; Assert-OtaLocalDirectory $inbox
 $zip=Get-OtaSafeAbsoluteFile (Join-Path $inbox ($SpoolId+'.zip'))
 $mf=Get-OtaSafeAbsoluteFile (Join-Path $inbox ($SpoolId+'.manifest.json'))
 $sig=Get-OtaSafeAbsoluteFile (Join-Path $inbox ($SpoolId+'.manifest.sig'))
 $r=$null;$lock=$null;$temp=$null;$armed=$false
 try{
  $r=& $ReserveLocalIdle $assignment
  if($null -eq $r){return @{status='DEFERRED';reason='AGENT_NOT_IDLE'}}
  if($r -isnot [IDisposable]){throw 'OTA_IDLE_RESERVATION'}
  $current=Read-OtaState (Join-Path $root 'current.json')
  Assert-OtaSlotIdentity $current (Join-Path $root 'slots')
  $high=[long]$current.sequence
  $priorFile=Join-Path $root 'activation.json'
  if([IO.File]::Exists($priorFile)){
   $old=Read-OtaState $priorFile
   if($old.status -cnotin 'HEALTHY','ROLLED_BACK' -or $old.highWater -isnot [long] -or $old.highWater -lt $high){return @{status='RECOVERY_REQUIRED';reason='PRIOR_ATTEMPT'}}
   $high=$old.highWater
  }
  $lock=[IO.File]::Open($zip,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
  if($lock.Length -gt 8388608 -or (Get-Item -LiteralPath $mf).Length -gt 65536 -or (Get-Item -LiteralPath $sig).Length -gt 1024){throw 'OTA_PACKAGE_BOUNDS'}
  $temp=Join-Path $root ('verify-'+[guid]::NewGuid().ToString('N'))
  [void][IO.Directory]::CreateDirectory($temp)
  $verify=@{
   ManifestBytes=[IO.File]::ReadAllBytes($mf);SignatureBytes=[IO.File]::ReadAllBytes($sig)
   LocalTrustedKeyModulusBase64=$Profile.PublisherModulus;LocalTrustedKeyExponentBase64=$Profile.PublisherExponent
   ExpectedReleaseId=$ReleaseId;ExpectedSequence=$Sequence;ExpectedVersion=$Version
   ExpectedManifestSha256=$ManifestSha256;ExpectedChannel=$Profile.ExpectedChannel
   LocalPackagePath=$zip;LocalStagingRoot=$temp;LastInstalledSequence=$high
  }
  $staged=Test-DesktopAgentOtaPackage @verify
  if($staged.status -cne 'STAGED'){throw 'OTA_NOT_VERIFIED'}
  Assert-OtaProductionDeltaPlan -Profile $Profile -RuntimeRoot $runtime -Inbox $inbox -SpoolId $SpoolId -VerifiedRunnerSha $staged.RunnerSha256 -ExpectedManifestHash $ManifestSha256 -Current $current -ManifestBytes $verify.ManifestBytes
  $arm=& $ConfirmServerArm $assignment $current
  if($arm -isnot [bool] -or -not $arm){return @{status='UNVERIFIED';reason='ARM_NOT_CONFIRMED'}}
  $armed=$true
  $stop={ $ok=& $StopLocal $assignment; return ($ok -is [bool] -and $ok) }.GetNewClosure()
  $launch={
   param($slotRoot,$slot,$nonce)
   foreach($file in $seals.Keys){
    if((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -cne $seals[$file]){throw 'OTA_LOCAL_CONFIGURATION_CHANGED'}
   }
   & $StartAgent $slotRoot $slot $nonce
  }.GetNewClosure()
  $activation=@{LocalStateRoot=$root;PackageVerifierArguments=$verify;AcquireLocalIdleReservation={ [IO.MemoryStream]::new() };StopLocal=$stop;LaunchLocal=$launch;CheckLocal=$CheckAgentHealth}
  $result=Invoke-DesktopAgentOtaActivation @activation
  if($result.status -cnotin 'HEALTHY','ROLLED_BACK'){return @{status='RECOVERY_REQUIRED';reason='LOCAL_OUTCOME_UNCONFIRMED'}}
  $receipt=& $FinishExactAttempt $assignment $result
  if(($result.status -ceq 'HEALTHY' -and $receipt -ceq 'SUCCEEDED') -or
     ($result.status -ceq 'ROLLED_BACK' -and $receipt -ceq 'ROLLED_BACK')){return @{status=$receipt}}
  return @{status='UNVERIFIED';reason='FINISH_NOT_CONFIRMED'}
 }catch{
  if($armed){return @{status='RECOVERY_REQUIRED';reason='ARMED_ATTEMPT_UNCONFIRMED'}}
  return @{status='UNVERIFIED';reason='PRECONDITION_FAILED'}
 }finally{
  if($lock){$lock.Dispose()}
  if($r -is [IDisposable]){$r.Dispose()}
  if($temp -and [IO.Path]::GetDirectoryName($temp) -ieq $root -and [IO.Path]::GetFileName($temp) -cmatch '^verify-[a-f0-9]{32}$'){
   try{Assert-OtaLocalDirectory $temp;[IO.Directory]::Delete($temp,$true)}catch{}
  }
 }
}
