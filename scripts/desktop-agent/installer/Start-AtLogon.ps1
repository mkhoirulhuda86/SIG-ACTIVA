#Requires -Version 7.2
[CmdletBinding()]
param([switch]$InteractiveSetup)
$ErrorActionPreference='Stop'
$d=$PSScriptRoot
try{
 $pins=Get-Content -LiteralPath (Join-Path $d 'ota-installer-pins.json') -Raw|ConvertFrom-Json -AsHashtable
 if($pins.Channel -cne 'production' -or $pins.Origin -cne 'https://sigactiva.vercel.app'){throw 'OTA_INSTALLER_SCOPE'}
 . (Join-Path $d 'Use-SignedRuntimeEnvironment.ps1')
 Use-SigActivaRuntimeEnvironment -Root $d
 $marker=Join-Path $d 'ota-activation.json'
 if($InteractiveSetup -and -not (Test-Path -LiteralPath $marker)){
  & (Join-Path $d 'Complete-DesktopAgentSapProfile.ps1') -ProfilePath (Join-Path $d 'sap-profile.production.json') | Out-Null
  & (Join-Path $d 'Complete-DesktopAgentPairing.ps1') -RuntimeRoot $d
 }
 if(-not (Test-Path -LiteralPath $marker -PathType Leaf)){exit 0}
 $mutex=[Threading.Mutex]::new($false,'Local\SIGActiva-DesktopAgent-Worker')
 try{
  try{$canStart=$mutex.WaitOne(0)}catch [Threading.AbandonedMutexException]{$canStart=$true}
  if($canStart){$mutex.ReleaseMutex()}
 }finally{$mutex.Dispose()}
 if($canStart -and -not (Test-Path -LiteralPath (Join-Path $d 'pause-agent.flag'))){
  . (Join-Path $d 'ota\Start-VerifiedDesktopAgentSlot.ps1')
  $started=Start-VerifiedDesktopAgentSlot -RuntimeRoot $d -ExpectedOrigin $pins.Origin
  if(-not $started.Process){throw 'OTA_START_UNCONFIRMED'}
 }
 & (Join-Path $d 'AgentControlPanel.ps1')
}catch{
 if($InteractiveSetup){Write-Host 'Agent belum dapat dimulai. Periksa token, paket resmi dan izin SAP/Windows.';Read-Host 'Tekan Enter untuk menutup'|Out-Null}
 exit 1
}
