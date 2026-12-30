#Requires -Version 7.2
[CmdletBinding()]
param(
 [Parameter(Mandatory)][string]$VerifiedSlot,
 [Parameter(Mandatory)][string]$OutputParent,
 [Parameter(Mandatory)][ValidatePattern('^[a-fA-f0-9]{64}$')][string]$ExpectedRunnerSha256
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'NativeLauncher.ps1')
$repo=Split-Path -Parent $PSScriptRoot
$root=(Get-Item -LiteralPath $VerifiedSlot -ErrorAction Stop).FullName
$source=Get-OtaSafeAbsoluteFile (Join-Path $root 'Run-DesktopAgent.ps1')
if ((Get-FileHash -LiteralPath $source).Hash -cne $ExpectedRunnerSha256.ToUpperInvariant()){throw 'OTA_BASELINE_CHANGED'}
$parent=(Get-Item -LiteralPath $OutputParent).FullName
if($parent -ieq $root -or $parent.StartsWith($root.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'OTA_OUTPUT_INSIDE_INSTALLATION'}
$payload=Join-Path $parent ('sig-hpp-parallel-ota-'+[guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $payload
$expected='(Join-Path $agentRuntimeRoot ''Run-SettlementActual.ps1'')'
$replacement='(Join-Path $PSScriptRoot ''Run-SettlementActual.ps1'')'
$code=[IO.File]::ReadAllText((Get-OtaSafeAbsoluteFile (Join-Path $repo 'Run-DesktopAgent.ps1')))
if(([regex]::Matches($code,[regex]::Escape($expected))).Count -ne 1){throw 'OTA_SETTLEMENT_HOOK_AMBIGUOUS'}
$newRunner=Join-Path $payload 'Run-DesktopAgent.ps1'
$code=$code.Replace($expected,$replacement)
Copy-Item -LiteralPath (Get-OtaSafeAbsoluteFile (Join-Path $repo 'Run-SettlementActual.ps1')) -Destination $payload
$null=New-Item -ItemType Directory -Path (Join-Path $payload 'settlement')
$items=@('settlement_actual_adapter.py','settlement_test_adapter.py','settlement_koc4_parallel.py')
foreach($name in $items){
 $relative=Join-Path 'settlement' $name
 Copy-Item -LiteralPath (Get-OtaSafeAbsoluteFile (Join-Path $repo $relative)) -Destination (Join-Path $payload $relative)
}
# Bind the four companion files to the signed runner on every start.
 $null=New-Item -ItemType Directory -Path (Join-Path $payload 'hpp')
$hppPaths=@('hpp/HppManagedScript.ps1','hpp/Run-HppEngine.ps1','hpp/COOIS_COGM.vbs','hpp/CKM3N_Worker.vbs','hpp/ckm3n_parallel.py')
foreach($relative in $hppPaths){Copy-Item -LiteralPath (Get-OtaSafeAbsoluteFile (Join-Path $repo $relative)) -Destination (Join-Path $payload $relative)}
$locallyPinnedFiles=$hppPaths+@('Run-SettlementActual.ps1')+@($items | ForEach-Object { 'settlement/'+$_ })
$rows=@(foreach($relative in $locallyPinnedFiles){
 $digest=(Get-FileHash -LiteralPath (Join-Path $payload $relative)).Hash
 " '$relative' = '$digest'"
})
$guard=@'
$settlementOtaFiles=@{
@@ENTRIES@@
}
foreach($settlementOtaFile in $settlementOtaFiles.Keys){
 $settlementOtaPath=Join-Path $PSScriptRoot $settlementOtaFile
 $settlementOtaItem=Get-Item -LiteralPath $settlementOtaPath -Force -ErrorAction Stop
 if($settlementOtaItem.PSIsContainer -or
    ($settlementOtaItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
    ($settlementOtaItem.Directory.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
    (Get-FileHash -LiteralPath $settlementOtaPath).Hash -cne $settlementOtaFiles[$settlementOtaFile]){
  throw 'OTA_SETTLEMENT_PAYLOAD_INTEGRITY'
 }
}
'@
$guard=$guard.Replace('@@ENTRIES@@',($rows -join [Environment]::NewLine))
$anchor='Set-StrictMode -Version Latest'
if(([regex]::Matches($code,[regex]::Escape($anchor))).Count -ne 1){throw 'OTA_SETTLEMENT_GUARD_ANCHOR'}
$code=$code.Replace($anchor,($anchor+[Environment]::NewLine+$guard))
[IO.File]::WriteAllText($newRunner,$code,[Text.UTF8Encoding]::new($false))
foreach($f in @($newRunner,(Join-Path $payload 'Run-SettlementActual.ps1'))){
 $tokens=$null;$bad=$null
 $null=[Management.Automation.Language.Parser]::ParseFile($f,[ref]$tokens,[ref]$bad)
 if($bad.Count){throw 'OTA_RUNNER_PARSE_FAILED'}
}
[pscustomobject]@{
 PayloadRoot=$payload
 BaselineSha256=$ExpectedRunnerSha256.ToLowerInvariant()
 Files=@('Run-DesktopAgent.ps1','Run-SettlementActual.ps1')+$hppPaths+@($items | ForEach-Object { 'settlement/'+$_ })
}
