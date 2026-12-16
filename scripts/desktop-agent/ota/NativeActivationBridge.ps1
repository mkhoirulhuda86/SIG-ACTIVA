# Dot-source alongside shared native launcher, verifier, activation, and P256 finish signer.
function Invoke-OtaNativeActivation {
 [CmdletBinding()]
 param([hashtable]$Config,[hashtable]$Context,[hashtable]$PackageArgs,
 [Security.Cryptography.ECDsa]$DeviceKey,[hashtable]$State,[scriptblock]$IdleReservation)
 $ErrorActionPreference='Stop'
 foreach($k in 'Root','PinnedOrigin','Origin','ExpectedChannel','RuntimeRoot'){if([string]::IsNullOrWhiteSpace($Config[$k])){throw "OTA_NATIVE_CONFIG_$k"}}
 if($Config.ExpectedChannel -cnotin 'staging','production' -or $Config.Origin -cne $Config.PinnedOrigin){throw 'OTA_SCOPE'}
 if($PackageArgs){$PackageArgs=@{}+$PackageArgs;$PackageArgs.ExpectedChannel=$Config.ExpectedChannel}
 $attempt=[hashtable]::Synchronized(@{Proof=$null;Observation=$null})
 $stop={
  if($null -eq $State.Worker){return $false}
  $ok=Request-OtaWindowsWorkerStop -Worker $State.Worker
  if($ok){$State.Worker=$null}
  return $ok
 }.GetNewClosure()
 $launch={
  param($slotRoot,$slot,$activationChallenge)
  if($State.Worker){throw 'OTA_PRIOR_WORKER_NOT_STOPPED'}
  $actual=@{Runner=(Join-Path $slotRoot 'Run-DesktopAgent.ps1');RunnerSha256=$slot.runnerSha256;Sequence=$slot.sequence;PackageSha256=$slot.packageSha256}
  $State.Worker=Start-OtaWindowsWorker -Config $Config -Slot $actual
  $State.Worker | Add-Member -NotePropertyName ManifestSha256 -NotePropertyValue $slot.manifestSha256
  $State.Worker | Add-Member -NotePropertyName Version -NotePropertyValue $slot.version
  $State.Worker | Add-Member -NotePropertyName ActivationChallenge -NotePropertyValue $activationChallenge
  return $State.Worker
 }.GetNewClosure()
 $check={
  param($worker,$activationChallenge)
  if($worker.ActivationChallenge -cne $activationChallenge){return $null}
  $outcome=if($worker.Sequence -eq $Context.BeforeSequence -and $worker.PackageSha256 -ceq $Context.BeforeDigest){'ROLLED_BACK'}
   elseif($worker.Sequence -eq $Context.NextSequence -and $worker.PackageSha256 -ceq $Context.NextDigest){'SUCCEEDED'}else{throw 'OTA_UNKNOWN_SLOT'}
  $expected=@{deviceId=$Config.DeviceId;targetId=$Context.TargetId;generation=$Context.Generation;attempt=$Context.Attempt;
   baselineStartId=$Context.BaselineStartId;startId=$worker.StartId;sequence=$worker.Sequence;
   packageSha256=$worker.PackageSha256;restartNonce=$Context.RestartNonce;childNonce=$worker.ChildNonce;outcome=$outcome}
  $attempt.Proof=New-OtaFinishProof -DeviceKey $DeviceKey -Child $worker.Process -Expected $expected -DeadlineMs 5000
  $attempt.Observation=@{startId=$worker.StartId;sequence=$worker.Sequence;packageSha256=$worker.PackageSha256;version=$worker.Version;healthy=$true}
  @{challenge=$activationChallenge;version=$worker.Version;manifestSha256=$worker.ManifestSha256;ready=$true}
 }.GetNewClosure()
 # Never authorize work from disconnected status alone: caller provides an acquired, local-idle reservation.
 $result=Invoke-DesktopAgentOtaActivation -LocalStateRoot $Config.Root -PackageVerifierArguments $PackageArgs -AcquireLocalIdleReservation $IdleReservation -StopLocal $stop -LaunchLocal $launch -CheckLocal $check
 if($result.status -cnotin 'HEALTHY','ROLLED_BACK' -or -not $attempt.Proof -or -not $attempt.Observation){return @{status=$result.status}}
 @{status=$result.status;observed=$attempt.Observation;proof=$attempt.Proof}
}
