#Requires -Version 7.2
[CmdletBinding()]
param(
 [Parameter(Mandatory)][string]$RuntimeRoot,
 [Parameter(Mandatory)][string]$OutputParent,
 [Parameter(Mandatory)][ValidatePattern('^[A-Fa-f0-9]{64}$')][string]$ExpectedInstalledRunnerSha256
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'NativeLauncher.ps1')
$src=Get-OtaSafeAbsoluteFile (Join-Path $RuntimeRoot 'Run-DesktopAgent.ps1')
$base=(Get-Item -LiteralPath $RuntimeRoot).FullName
$out=(Get-Item -LiteralPath $OutputParent -ErrorAction Stop).FullName
if($out -ieq $base -or $out.StartsWith($base.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'OTA_OUTPUT_INSIDE_INSTALLATION'}
$srcHash=(Get-FileHash -Algorithm SHA256 -LiteralPath $src).Hash
if($srcHash -cne $ExpectedInstalledRunnerSha256.ToUpperInvariant()){throw 'OTA_BASELINE_CHANGED'}
$dest=Join-Path $out ('sig-activa-ota-payload-'+[guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $dest
$old=Join-Path $dest 'legacy';$payload=Join-Path $dest 'payload'
$null=New-Item -ItemType Directory -Path $old,$payload
$original=Join-Path $old 'Run-DesktopAgent.ps1'
Copy-Item -LiteralPath $src -Destination $original
if((Get-FileHash -Algorithm SHA256 -LiteralPath $original).Hash -cne $srcHash){throw 'OTA_BASELINE_COPY_CHANGED'}
$patched=& (Join-Path $PSScriptRoot 'Add-DesktopAgentOtaRunnerProbe.ps1') -Source $original -ExpectedRunnerSha256 $srcHash
if($patched -isnot [string] -or [string]::IsNullOrWhiteSpace($patched)){throw 'OTA_PATCH_EMPTY'}
[IO.File]::WriteAllText((Join-Path $payload 'Run-DesktopAgent.ps1'),$patched,[Text.UTF8Encoding]::new($false))
$helper='Publish-OtaWorkerStartupProof.ps1'
Copy-Item -LiteralPath (Get-OtaSafeAbsoluteFile (Join-Path $PSScriptRoot $helper)) -Destination (Join-Path $payload $helper)
# VBS, panel, worker helpers, catalog, pairing, and SAP profile retain their exact original locations.
[pscustomobject]@{PayloadRoot=$payload;LegacyRunner=$original;LegacySha256=$srcHash;Files=@('Run-DesktopAgent.ps1',$helper)}
