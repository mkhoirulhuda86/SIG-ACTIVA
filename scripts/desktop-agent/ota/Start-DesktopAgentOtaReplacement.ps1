# Called only by the one-shot OTA coordinator. No startup registration here.
function New-DesktopAgentOtaReplacementBridge {
 [CmdletBinding()]
 param(
  [Parameter(Mandatory)][hashtable]$Config,
  [Parameter(Mandatory)][Security.Cryptography.ECDsa]$DeviceKey,
  [Parameter(Mandatory)][hashtable]$FinishContext
 )
 $ErrorActionPreference='Stop'
 if($Config.Origin -cne 'https://sigactiva.vercel.app' -or $Config.PinnedOrigin -cne $Config.Origin -or $DeviceKey.KeySize -ne 256){throw 'OTA_RESTART_SCOPE'}
 $native=Get-Command Start-OtaWindowsWorker -CommandType Function -ErrorAction Stop
 $finish=Get-Command New-OtaFinishProof -CommandType Function -ErrorAction Stop
 if($Config.ExpectedChannel -cne 'production' -or $Config.OneShotProcessSha256 -cnotmatch '^[a-f0-9]{64}$'){throw 'OTA_RESTART_NOT_ENROLLED'}
 $localConfig=@{}+$Config
 $localConfig.OneShotCooperativeStop=$true
 $localContext=@{}+$FinishContext
 foreach($name in 'DeviceId','TargetId','Generation','BaselineStartId'){
  if($localContext[$name] -cnotmatch '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$' -or $localContext[$name] -eq [guid]::Empty.ToString()){throw 'OTA_RESTART_CONTEXT'}
 }
 if($localContext.DeviceId -cne $localConfig.DeviceId){throw 'OTA_RESTART_DEVICE'}
 foreach($name in 'BeforeDigest','NextDigest','RestartNonce'){
  if($localContext[$name] -cnotmatch '^[a-f0-9]{64}$'){throw 'OTA_RESTART_CONTEXT'}
 }
 if($localContext.Attempt -lt 1 -or $localContext.BeforeSequence -lt 1 -or $localContext.NextSequence -le $localContext.BeforeSequence){throw 'OTA_RESTART_SEQUENCE'}
 $receipt=[hashtable]::Synchronized(@{Proof=$null;Observation=$null})
 $launch={
  param($slotRoot,$slot,$challenge)
  if(Test-Path -LiteralPath (Join-Path $localConfig.RuntimeRoot 'pause-agent.flag')){throw 'OTA_MANUALLY_PAUSED'}
  $runner=Get-OtaSafeAbsoluteFile (Join-Path $slotRoot 'Run-DesktopAgent.ps1')
  if((Get-FileHash -LiteralPath $runner -Algorithm SHA256).Hash -ine $slot.runnerSha256){throw 'OTA_RESTART_RUNNER_HASH'}
  $astTokens=$null;$errors=$null
  $ast=[System.Management.Automation.Language.Parser]::ParseFile($runner,[ref]$astTokens,[ref]$errors)
  if($errors -or -not $ast.ParamBlock){throw 'OTA_RESTART_RUNNER_PARSE'}
  $names=@($ast.ParamBlock.Parameters | ForEach-Object {$_.Name.VariablePath.UserPath})
  foreach($required in 'OtaStartupProbe','OtaPinnedOrigin','OtaRuntimeRoot'){if($required -notin $names){throw 'OTA_RESTART_PROBE_NOT_INSTALLED'}}
  $actual=@{Runner=$runner;RunnerSha256=$slot.runnerSha256;Sequence=$slot.sequence;PackageSha256=$slot.packageSha256}
  $worker=& $native -Config $localConfig -Slot $actual
  $worker | Add-Member -NotePropertyName Version -NotePropertyValue $slot.version
  $worker | Add-Member -NotePropertyName ManifestSha256 -NotePropertyValue $slot.manifestSha256
  $worker | Add-Member -NotePropertyName ActivationChallenge -NotePropertyValue $challenge
  $worker
 }.GetNewClosure()
 $check={
  param($worker,$challenge)
  if($worker.ActivationChallenge -cne $challenge){throw 'OTA_RESTART_CHALLENGE'}
  $outcome=if($worker.Sequence -eq $localContext.NextSequence -and $worker.PackageSha256 -ceq $localContext.NextDigest){'SUCCEEDED'}
   elseif($worker.Sequence -eq $localContext.BeforeSequence -and $worker.PackageSha256 -ceq $localContext.BeforeDigest){'ROLLED_BACK'}
   else{throw 'OTA_RESTART_SLOT_UNKNOWN'}
  $expected=@{deviceId=$localContext.DeviceId;targetId=$localContext.TargetId;generation=$localContext.Generation;attempt=$localContext.Attempt;
    baselineStartId=$localContext.BaselineStartId;startId=$worker.StartId;sequence=$worker.Sequence;packageSha256=$worker.PackageSha256;
    restartNonce=$localContext.RestartNonce;childNonce=$worker.ChildNonce;outcome=$outcome}
  $signed=& $finish -DeviceKey $DeviceKey -Child $worker.Process -Expected $expected -DeadlineMs 5000
  if($signed -cnotmatch '^[A-Za-z0-9_-]{86}$'){throw 'OTA_RESTART_PROOF'}
  $receipt.Proof=$signed
  $receipt.Observation=@{startId=$worker.StartId;sequence=$worker.Sequence;version=$worker.Version;packageSha256=$worker.PackageSha256;healthy=$true}
  @{challenge=$challenge;version=$worker.Version;manifestSha256=$worker.ManifestSha256;ready=$true}
 }.GetNewClosure()
 @{LaunchLocal=$launch;CheckLocal=$check;Receipt=$receipt}
}

