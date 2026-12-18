#Requires -Version 7.2
# Start only the signed current worker. This path never claims an OTA assignment.
. (Join-Path $PSScriptRoot 'NativeLauncher.ps1')
. (Join-Path $PSScriptRoot 'Invoke-DesktopAgentOtaActivation.ps1')
. (Join-Path $PSScriptRoot 'Get-DesktopAgentOtaBootObservation.ps1')
. (Join-Path $PSScriptRoot 'ReceiveWorkerProbe.ps1')
function Start-VerifiedDesktopAgentSlot {
 [CmdletBinding()]
 param([Parameter(Mandatory)][string]$RuntimeRoot,[Parameter(Mandatory)][string]$ExpectedOrigin)
 $ErrorActionPreference='Stop'
 Assert-OtaLocalDirectory $RuntimeRoot
 $runtime=(Get-Item -LiteralPath $RuntimeRoot).FullName
 if(Test-Path -LiteralPath (Join-Path $runtime 'pause-agent.flag')){throw 'OTA_MANUALLY_PAUSED'}
 $marker=Read-OtaState (Get-OtaSafeAbsoluteFile (Join-Path $runtime 'ota-activation.json'))
 $profilePath=Get-OtaSafeAbsoluteFile $marker.profilePath
 $p=Read-OtaState $profilePath
 if(-not (Test-OtaChannelOrigin $p.ExpectedChannel $ExpectedOrigin) -or $p.Origin -cne $ExpectedOrigin -or
    $p.PinnedOrigin -cne $ExpectedOrigin -or $p.RuntimeRoot -ine $runtime -or $p.InstallId -cnotmatch '^[a-f0-9]{32}$'){
  throw 'OTA_BOOT_SCOPE'
 }
 $root=Join-Path ([IO.Path]::GetDirectoryName($runtime)) ('DesktopAgentOta-'+$p.ExpectedChannel+'-'+$p.InstallId)
 if($p.Root -ine $root -or $profilePath -ine (Join-Path $root 'ota-profile.json')){throw 'OTA_BOOT_SCOPE'}
 Assert-OtaLocalDirectory $root
 $slot=Read-OtaState (Get-OtaSafeAbsoluteFile (Join-Path $root 'current.json'))
 $slots=Join-Path $root 'slots'
 Assert-OtaSlotIdentity $slot $slots
 $runner=Get-OtaSafeAbsoluteFile (Join-Path (Get-OtaSlot $slots $slot.slot) 'Run-DesktopAgent.ps1')
 $proof=Join-Path (Join-Path $root 'verified-manifests') $slot.manifestSha256
 $null=New-DesktopAgentOtaBootObservation -RunnerPath $runner -StateRoot $root -ManifestPath (Join-Path $proof 'manifest.json') -SignaturePath (Join-Path $proof 'manifest.sig') -PublisherModulus $p.PublisherModulus -PublisherExponent $p.PublisherExponent -ExpectedChannel $p.ExpectedChannel
 $p.OneShotCooperativeStop=$true
 $worker=Start-OtaWindowsWorker -Config $p -Slot @{Runner=$runner;RunnerSha256=$slot.runnerSha256;Sequence=$slot.sequence;PackageSha256=$slot.packageSha256}
 $worker|Add-Member -NotePropertyName Version -NotePropertyValue $slot.version
 try{
  $null=Receive-OtaWorkerStartupObservation -Worker $worker -DeadlineMs 22000
  return $worker
 }catch{
  if(-not (Request-OtaWindowsWorkerStop -Worker $worker)){throw 'OTA_BOOT_OUTCOME_UNKNOWN'}
  throw
 }
}
