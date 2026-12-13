# Routes the two TB companies to locally provisioned, integrity-pinned SAP adapters.
# The server supplies company and period, never a command or a path to run.
[CmdletBinding(DefaultParameterSetName='Extract')]
param(
 [Parameter(Mandatory,ParameterSetName='Extract')][string]$RequestPath,
 [Parameter(Mandatory,ParameterSetName='Extract')][string]$WorkbookPath,
 [Parameter(Mandatory,ParameterSetName='Extract')][string]$SapProfilePath,
 [Parameter(Mandatory,ParameterSetName='Check')][switch]$CheckConfiguration,
 [Parameter(ParameterSetName='Check')][ValidateSet('2000','7000')][string]$PilotCompanyCode,
 [Parameter(Mandatory,ParameterSetName='List')][switch]$ListSupportedPeriods
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest

if(-not $env:SIG_ACTIVA_TB_SAP_LIVE_MANIFEST){throw 'Live SAP adapter manifest is not configured.'}
$manifestFile=Get-Item -LiteralPath $env:SIG_ACTIVA_TB_SAP_LIVE_MANIFEST
if($manifestFile.PSIsContainer -or $manifestFile.Length -gt 131072){throw 'Invalid live adapter manifest.'}
$manifest=Get-Content -LiteralPath $manifestFile.FullName -Raw | ConvertFrom-Json
if($manifest.protocol -ne 1 -or $manifest.mode -cne 'SAP_LIVE'){throw 'Manifest is not a live SAP configuration.'}

function Resolve-LiveWrapper([string]$company,$entry) {
 if($null -eq $entry){throw 'No local SAP adapter approved for company.'}
 $file=[string]$entry.script
 if($file -cnotmatch '^Tb(?:2000|7000)-[A-Za-z0-9_-]+\.ps1$' -or -not $file.StartsWith("Tb$company-") -or
  [string]$entry.sha256 -cnotmatch '^[a-f0-9]{64}$'){throw "Invalid live SAP adapter entry for $company."}
 $scriptFile=Get-Item -LiteralPath (Join-Path $manifestFile.DirectoryName $file)
 if($scriptFile.PSIsContainer -or ($scriptFile.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
  (Get-FileHash -LiteralPath $scriptFile.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne [string]$entry.sha256){
  throw "Unverified live SAP adapter for $company."
 }
 return $scriptFile.FullName
}
$extra=$manifest.PSObject.Properties['periodAware']
function Read-TbScope($obj){
 if($obj.companyCode -isnot [string] -or $obj.companyCode -cnotin @('2000','7000') -or
   ($obj.fiscalYear -isnot [int] -and $obj.fiscalYear -isnot [long]) -or $obj.fiscalYear -lt 2000 -or $obj.fiscalYear -gt 2100 -or
   ($obj.fiscalPeriod -isnot [int] -and $obj.fiscalPeriod -isnot [long]) -or $obj.fiscalPeriod -lt 1 -or $obj.fiscalPeriod -gt 12){
  throw 'Invalid company or fiscal period.'
 }
 [pscustomobject]@{companyCode=$obj.companyCode;fiscalYear=[int]$obj.fiscalYear;fiscalPeriod=[int]$obj.fiscalPeriod}
}
function Is-TbNovember($sc){$sc.fiscalYear -eq 2026 -and $sc.fiscalPeriod -eq 11}
function Match-TbScope($a,$b){$a.companyCode -ceq $b.companyCode -and $a.fiscalYear -eq $b.fiscalYear -and $a.fiscalPeriod -eq $b.fiscalPeriod}
function Assert-Tb2000Toolchain{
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
}
function Read-MonthFile([string]$path,[string]$pin,[string]$purpose,$scope) {
 if(-not $path -or $pin -cnotmatch '^[a-f0-9]{64}$'){throw 'Monthly input is not explicitly approved.'}
 $file=Get-Item -LiteralPath $path
 if($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -gt 16384 -or
   (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne $pin){throw 'Monthly input hash verification failed.'}
 $doc=Get-Content -LiteralPath $file.FullName -Raw|ConvertFrom-Json
 if($doc.purpose -cne $purpose -or -not (Match-TbScope (Read-TbScope $doc) $scope)){
  throw 'Monthly input approval belongs to another period.'
 }
 if($purpose -ceq 'APPROVED_PRODUCTION_DMO' -and @($doc.prices).Count -ne 2){throw 'The DMO approval is incomplete.'}
 $file.FullName
}
function Local-MonthFile($desc){
 if($desc.file -isnot [string] -or $desc.file -cnotmatch '^[A-Za-z0-9_-]+\.json$'){throw 'Invalid monthly input filename.'}
 Join-Path $manifestFile.DirectoryName $desc.file
}
function Get-TbConfiguration($scope){
 $company=$scope.companyCode
 $base=$manifest.companies.PSObject.Properties[$company]
 $overrides=@{}
 if(Is-TbNovember $scope){
  if($null -eq $base){throw 'No November approval for the requested company.'}
  $adapter=Resolve-LiveWrapper $company $base.Value
  if($company -ceq '7000'){
   $null=Read-MonthFile $env:SIG_ACTIVA_TB7000_DMO_APPROVAL $env:SIG_ACTIVA_TB7000_DMO_APPROVAL_SHA256 'APPROVED_PRODUCTION_DMO' $scope
  }
 }else{
  $candidate=if($extra){$extra.Value.PSObject.Properties[$company]}else{$null}
  if($null -eq $candidate){throw 'This company has no verified period-aware SAP wrapper.'}
  $wrapper=$candidate.Value
  if($null -ne $base -and $wrapper.sha256 -ceq $base.Value.sha256){throw 'A November-only wrapper cannot claim other periods.'}
  if($wrapper.periods -isnot [array] -or $wrapper.periods.Count -gt 59){throw 'Invalid locally approved period list.'}
  $compatible=@(foreach($entry in $wrapper.periods){
    if(Match-TbScope (Read-TbScope $entry) $scope){$entry}
  })
  if($compatible.Count -ne 1){throw 'No unique local approval for the requested fiscal period.'}
  $adapter=Resolve-LiveWrapper $company $wrapper
  if($company -ceq '7000'){
   $dmo=$compatible[0].dmo
   $gi=$compatible[0].gi
   $overrides.SIG_ACTIVA_TB7000_DMO_APPROVAL=Read-MonthFile (Local-MonthFile $dmo) $dmo.sha256 'APPROVED_PRODUCTION_DMO' $scope
   $overrides.SIG_ACTIVA_TB7000_DMO_APPROVAL_SHA256=$dmo.sha256
   if($gi.mode -ceq 'PINNED'){
    $overrides.SIG_ACTIVA_TB7000_GI_APPROVAL=Read-MonthFile (Local-MonthFile $gi) $gi.sha256 'APPROVED_PRODUCTION_GI' $scope
    $overrides.SIG_ACTIVA_TB7000_GI_APPROVAL_SHA256=$gi.sha256
   }elseif($gi.mode -ceq 'NONE'){
    $overrides.SIG_ACTIVA_TB7000_GI_APPROVAL=$null
    $overrides.SIG_ACTIVA_TB7000_GI_APPROVAL_SHA256=$null
   }else{throw 'GI mode must be explicitly approved for this period.'}
  }
 }
 if($company -ceq '2000'){Assert-Tb2000Toolchain}
 @{adapter=$adapter;overrides=$overrides}
}
if($CheckConfiguration -or $ListSupportedPeriods){
 if($CheckConfiguration){
  $company=if($PilotCompanyCode){$PilotCompanyCode}else{'7000'}
  $null=Get-TbConfiguration ([pscustomobject]@{companyCode=$company;fiscalYear=2026;fiscalPeriod=11})
  'TB_LIVE_ADAPTERS_PINNED'
 }else{
  foreach($company in @('7000','2000')){
   $sc=[pscustomobject]@{companyCode=$company;fiscalYear=2026;fiscalPeriod=11}
   try{$null=Get-TbConfiguration $sc; $sc}catch{}
   $entry=if($extra){$extra.Value.PSObject.Properties[$company]}else{$null}
   if($null -eq $entry){continue}
   foreach($raw in $entry.Value.periods){
    try{
     $sc=Read-TbScope $raw
     if($sc.companyCode -cne $company -or (Is-TbNovember $sc)){continue}
     $null=Get-TbConfiguration $sc
     $sc
    }catch{} # Fail closed and report only scopes that pass all local checks.
   }
  }
 }
 return
}

$requestFile=Get-Item -LiteralPath $RequestPath
$profileFile=Get-Item -LiteralPath $SapProfilePath
if($requestFile.PSIsContainer -or $profileFile.PSIsContainer -or $requestFile.Length -gt 4096){
 throw 'Expected a typed job request and a local SAP profile.'
}
$job=Get-Content -LiteralPath $requestFile.FullName -Raw | ConvertFrom-Json
$scope=Read-TbScope $job
$parent=Get-Item -LiteralPath (Split-Path -Parent $WorkbookPath)
$workbook=[IO.Path]::GetFullPath($WorkbookPath)
if($parent.FullName -ne $requestFile.DirectoryName -or ($parent.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
  [IO.Path]::GetFileName($workbook) -cne 'workbook.xlsx' -or (Test-Path -LiteralPath $workbook)){
 throw 'Expected a new workbook in the isolated job folder.'
}
$approved=Get-TbConfiguration $scope
$previous=@{}
$local:LASTEXITCODE=0
try {
 foreach($key in $approved.overrides.Keys){
  $previous[$key]=[Environment]::GetEnvironmentVariable($key,'Process')
  [Environment]::SetEnvironmentVariable($key,$approved.overrides[$key],'Process')
 }
 & $approved.adapter -RequestPath $requestFile.FullName -WorkbookPath $workbook -SapProfilePath $profileFile.FullName
}finally{
 foreach($key in $previous.Keys){[Environment]::SetEnvironmentVariable($key,$previous[$key],'Process')}
}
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
