# Routes the two TB companies to locally provisioned, integrity-pinned SAP adapters.
# The server supplies company and period, never a command or a path to run.
[CmdletBinding(DefaultParameterSetName='Extract')]
param(
 [Parameter(Mandatory,ParameterSetName='Extract')][string]$RequestPath,
 [Parameter(Mandatory,ParameterSetName='Extract')][string]$WorkbookPath,
 [Parameter(Mandatory,ParameterSetName='Extract')][string]$SapProfilePath,
 [Parameter(Mandatory,ParameterSetName='Check')][switch]$CheckConfiguration,
 [Parameter(ParameterSetName='Check')][ValidateSet('2000','7000')][string]$PilotCompanyCode
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest

if(-not $env:SIG_ACTIVA_TB_SAP_LIVE_MANIFEST){throw 'Live SAP adapter manifest is not configured.'}
$manifestFile=Get-Item -LiteralPath $env:SIG_ACTIVA_TB_SAP_LIVE_MANIFEST
if($manifestFile.PSIsContainer -or $manifestFile.Length -gt 16384){throw 'Invalid live adapter manifest.'}
$manifest=Get-Content -LiteralPath $manifestFile.FullName -Raw | ConvertFrom-Json
if($manifest.protocol -ne 1 -or $manifest.mode -cne 'SAP_LIVE'){throw 'Manifest is not a live SAP configuration.'}

function Resolve-LiveWrapper([string]$company) {
 $entry=$manifest.companies.PSObject.Properties[$company]
 if($null -eq $entry){throw "No live SAP adapter approved for company $company."}
 $file=[string]$entry.Value.script
 if($file -cnotmatch '^Tb(?:2000|7000)-[A-Za-z0-9_-]+\.ps1$' -or -not $file.StartsWith("Tb$company-") -or
  [string]$entry.Value.sha256 -cnotmatch '^[a-f0-9]{64}$'){throw "Invalid live SAP adapter entry for $company."}
 $scriptFile=Get-Item -LiteralPath (Join-Path $manifestFile.DirectoryName $file)
 if($scriptFile.PSIsContainer -or ($scriptFile.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
  (Get-FileHash -LiteralPath $scriptFile.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne [string]$entry.Value.sha256){
  throw "Unverified live SAP adapter for $company."
 }
 return $scriptFile.FullName
}
if($CheckConfiguration){
 $companies=if($PilotCompanyCode){@($PilotCompanyCode)}else{@('7000')}
 foreach($company in $companies){$null=Resolve-LiveWrapper $company}
 if($PilotCompanyCode -ceq '2000'){
  $adib=$env:SIG_ACTIVA_TB2000_ADIB_ROOT
  $python=$env:SIG_ACTIVA_TB2000_PYTHON
  $pn=$env:SIG_ACTIVA_TB2000_PYTHON_SHA256
  if(-not $adib -or -not $python -or $pn -cnotmatch '^[a-f0-9]{64}$' -or
    (Get-FileHash -LiteralPath $python).Hash.ToLowerInvariant() -cne $pn){throw 'Approved TB 2000 toolchain is not configured.'}
  $pins=Get-Content -LiteralPath (Join-Path $adib 'tb2000-input-hashes.json') -Raw | ConvertFrom-Json
  foreach($component in @(@{File='runtime\sap_pull_runtime.vbs';Hash=$pins.runtimeSha256},@{File='tb_processor.ps1';Hash=$pins.processorSha256},@{File='TB_TEMPLATE_2000.xlsx';Hash=$pins.templateSha256})){
   if($component.Hash -cnotmatch '^[a-f0-9]{64}$' -or
      (Get-FileHash -LiteralPath (Join-Path $adib $component.File)).Hash.ToLowerInvariant() -cne $component.Hash){throw 'Unverified TB 2000 source component.'}
  }
  'TB_LIVE_ADAPTERS_PINNED'
  return
 }
 $approval=$env:SIG_ACTIVA_TB7000_DMO_APPROVAL
 $pin=$env:SIG_ACTIVA_TB7000_DMO_APPROVAL_SHA256
 if(-not $approval -or $pin -cnotmatch '^[a-f0-9]{64}$'){throw 'Approved production DMO inputs are not configured.'}
 $file=Get-Item -LiteralPath $approval
 if($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -gt 16384 -or
     (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne $pin){throw 'Production DMO input failed integrity verification.'}
 $prices=Get-Content -LiteralPath $file.FullName -Raw|ConvertFrom-Json
 if($prices.purpose -cne 'APPROVED_PRODUCTION_DMO' -or $prices.companyCode -cne '7000' -or
    $prices.fiscalYear -ne 2026 -or $prices.fiscalPeriod -ne 11 -or @($prices.prices).Count -ne 2){throw 'Production DMO approval is incomplete.'}
 'TB_LIVE_ADAPTERS_PINNED'
 return
}

$requestFile=Get-Item -LiteralPath $RequestPath
$profileFile=Get-Item -LiteralPath $SapProfilePath
if($requestFile.PSIsContainer -or $profileFile.PSIsContainer -or $requestFile.Length -gt 4096){
 throw 'Expected a typed job request and a local SAP profile.'
}
$job=Get-Content -LiteralPath $requestFile.FullName -Raw | ConvertFrom-Json
if($job.companyCode -isnot [string] -or $job.companyCode -cnotin @('2000','7000') -or
  ($job.fiscalYear -isnot [int] -and $job.fiscalYear -isnot [long]) -or $job.fiscalYear -ne 2026 -or
  ($job.fiscalPeriod -isnot [int] -and $job.fiscalPeriod -isnot [long]) -or $job.fiscalPeriod -ne 11){
 throw 'Invalid company or fiscal period.'
}
$parent=Get-Item -LiteralPath (Split-Path -Parent $WorkbookPath)
$workbook=[IO.Path]::GetFullPath($WorkbookPath)
if($parent.FullName -ne $requestFile.DirectoryName -or ($parent.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
  [IO.Path]::GetFileName($workbook) -cne 'workbook.xlsx' -or (Test-Path -LiteralPath $workbook)){
 throw 'Expected a new workbook in the isolated job folder.'
}
$adapter=Resolve-LiveWrapper $job.companyCode
$local:LASTEXITCODE=0
& $adapter -RequestPath $requestFile.FullName -WorkbookPath $workbook -SapProfilePath $profileFile.FullName
if($LASTEXITCODE -ne 0){throw 'SAP extraction adapter failed.'}
$output=Get-Item -LiteralPath $workbook
if($output.PSIsContainer -or ($output.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
  $output.Length -lt 1024 -or $output.Length -gt 25MB){throw 'Invalid live SAP workbook.'}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=[IO.Compression.ZipFile]::OpenRead($workbook)
try{
 if(-not $zip.GetEntry('xl/workbook.xml') -or -not $zip.GetEntry('[Content_Types].xml') -or $zip.GetEntry('xl/vbaProject.bin')){
  throw 'Expected an ordinary, macro-free XLSX workbook.'
 }
}finally{$zip.Dispose()}
# Engine 1 independently checks native fiscal headers, source coverage and totals.
