# Offline: parse the dispatcher without loading or executing it.
[CmdletBinding()]
param([string]$Path = (Join-Path $PSScriptRoot '../../scripts/desktop-agent/Run-DesktopAgent.ps1'))
$ErrorActionPreference='Stop'
$tokens=$null
$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile((Resolve-Path -LiteralPath $Path).Path,[ref]$tokens,[ref]$errors)
if($errors.Count -ne 0){
 $errors | ForEach-Object {Write-Host ("Line "+$_.Extent.StartLineNumber+": "+$_.Message)}
 throw 'Desktop Agent syntax failed.'
}
$names=@($ast.ParamBlock.Parameters | ForEach-Object {$_.Name.VariablePath.UserPath})
if($names -cnotcontains 'Tb2000AdjustmentStaging' -or $names -cnotcontains 'Tb2000StagingCatalogSha256'){
 throw 'TB 2000 explicit opt-in is absent.'
}
Write-Output 'TB2000_WORKER_AST_OK'
