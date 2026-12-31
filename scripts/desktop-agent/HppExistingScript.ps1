[CmdletBinding()]
param(
 [Parameter(Mandatory)][string]$RequestPath,
 [Parameter(Mandatory)][string]$ResultPath,
 [Parameter(Mandatory)][string]$PythonExe
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
# Compatibility entry point for packaged callers. Never run the former mutable
# external HPP engine; the caller must pass the locally pinned Python executable.
$managed=Join-Path $PSScriptRoot 'hpp\HppManagedScript.ps1'
if(-not (Test-Path -LiteralPath $managed -PathType Leaf)){throw 'HPP_MANAGED_RUNNER_UNAVAILABLE'}
& $managed -RequestPath $RequestPath -ResultPath $ResultPath -RuntimeRoot $PSScriptRoot -PythonExe $PythonExe
if($LASTEXITCODE -eq 75){exit 75}
