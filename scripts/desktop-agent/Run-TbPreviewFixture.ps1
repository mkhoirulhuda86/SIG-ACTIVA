# Local calibration only. A pinned workbook is not advertised as a new SAP extraction.
[CmdletBinding()]
param(
 [Parameter(Mandatory=$true)][string]$RequestPath,
 [Parameter(Mandatory=$true)][string]$WorkbookPath,
 [Parameter(Mandatory=$true)][string]$SapProfilePath
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if(-not $env:SIG_ACTIVA_TB_PREVIEW_FIXTURE_MANIFEST){throw 'Fixture manifest is not configured.'}
$manifestPath=(Resolve-Path -LiteralPath $env:SIG_ACTIVA_TB_PREVIEW_FIXTURE_MANIFEST).Path
$manifest=Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
$job=Get-Content -LiteralPath $RequestPath -Raw | ConvertFrom-Json
if($manifest.mode -cne 'LOCAL_FIXTURE' -or [string]$job.companyCode -cnotmatch '^(2000|7000)$' -or
 [int]$job.fiscalYear -ne [int]$manifest.fiscalYear -or [int]$job.fiscalPeriod -ne [int]$manifest.fiscalPeriod -or
 $job.companyCode -cne $manifest.companyCode){throw 'Fixture does not match the requested company and period.'}
$source=(Resolve-Path -LiteralPath ([string]$manifest.workbookPath)).Path
if([IO.Path]::GetExtension($source) -ine '.xlsx' -or [IO.Path]::GetExtension($WorkbookPath) -ine '.xlsx'){
 throw 'Expected XLSX paths.'
}
if($manifest.sha256 -cnotmatch '^[a-f0-9]{64}$' -or (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.ToLowerInvariant() -cne $manifest.sha256){
 throw 'Fixture is not the locally verified workbook.'
}
if((Get-Item -LiteralPath $source).Length -gt 2MB){throw 'Fixture exceeds preview limit.'}
[System.IO.File]::Copy($source,$WorkbookPath,$false)
