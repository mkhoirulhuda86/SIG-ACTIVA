#Requires -Version 7.2
[CmdletBinding()]param()
$ErrorActionPreference='Stop'
if(-not $IsWindows){throw 'Staging OTA canary is Windows-only.'}
. (Join-Path $PSScriptRoot 'Verify-DesktopAgentPackage.ps1')
Assert-OtaLocalDirectory (Join-Path $env:LOCALAPPDATA 'SIGActiva\DesktopAgentOtaStaging')
$mutex=[Threading.Mutex]::new($false,'Local\SIGActiva-DesktopAgent-Ota-Staging-Canary')
$own=$false
try{
 try{$own=$mutex.WaitOne(0)}catch [Threading.AbandonedMutexException]{$own=$true}
 if(-not $own){return}
 $node=(Get-Command node.exe -CommandType Application -ErrorAction Stop).Source
 & $node (Join-Path $PSScriptRoot 'staging-windows-canary.mjs') (Join-Path $PSHOME 'pwsh.exe')
 if($LASTEXITCODE -ne 0){throw 'Staging OTA canary could not start.'}
}finally{
 if($own){$mutex.ReleaseMutex()}
 $mutex.Dispose()
}
