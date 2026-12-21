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
$payload=Join-Path $parent ('sig-settlement-parallel-ota-'+[guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $payload
$expected='(Join-Path $agentRuntimeRoot ''Run-SettlementActual.ps1'')'
$replacement='(Join-Path $PSScriptRoot ''Run-SettlementActual.ps1'')'
$code=[IO.File]::ReadAllText($source)
if(([regex]::Matches($code,[regex]::Escape($expected))).Count -ne 1){throw 'OTA_SETTLEMENT_HOOK_AMBIGUOUS'}
$newRunner=Join-Path $payload 'Run-DesktopAgent.ps1'
[IO.File]::WriteAllText($newRunner,$code.Replace($expected,$replacement),[Text.UTF8Encoding]::new($false))
Copy-Item -LiteralPath (Get-OtaSafeAbsoluteFile (Join-Path $repo 'Run-SettlementActual.ps1')) -Destination $payload
$null=New-Item -ItemType Directory -Path (Join-Path $payload 'settlement')
$items=@('settlement_actual_adapter.py','settlement_test_adapter.py','settlement_koc4_parallel.py')
foreach($name in $items){
 $relative=Join-Path 'settlement' $name
 Copy-Item -LiteralPath (Get-OtaSafeAbsoluteFile (Join-Path $repo $relative)) -Destination (Join-Path $payload $relative)
}
foreach($f in @($newRunner,(Join-Path $payload 'Run-SettlementActual.ps1'))){
 $tokens=$null;$bad=$null
 $null=[Management.Automation.Language.Parser]::ParseFile($f,[ref]$tokens,[ref]$bad)
 if($bad.Count){throw 'OTA_RUNNER_PARSE_FAILED'}
}
[pscustomobject]@{
 PayloadRoot=$payload
 BaselineSha256=$ExpectedRunnerSha256.ToLowerInvariant()
 Files=@('Run-DesktopAgent.ps1','Run-SettlementActual.ps1')+@($items | ForEach-Object { 'settlement/'+$_ })
}
