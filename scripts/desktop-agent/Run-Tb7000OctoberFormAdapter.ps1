# Isolated Preview-only dispatcher. Local manifest pins the existing private Adib wrapper and collector.
[CmdletBinding(DefaultParameterSetName='Extract')]
param(
 [Parameter(Mandatory,ParameterSetName='List')][switch]$ListSupportedPeriods,
 [Parameter(Mandatory,ParameterSetName='Extract')][string]$RequestPath,
 [Parameter(Mandatory,ParameterSetName='Extract')][string]$WorkbookPath,
 [Parameter(Mandatory,ParameterSetName='Extract')][string]$SapProfilePath,
 [Parameter(Mandatory,ParameterSetName='Extract')][ValidateSet('SAP_CAPTURE','FORM_RESUME')][string]$StagePhase,
 [Parameter(Mandatory,ParameterSetName='Extract')][string]$OriginalJobId
)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
function Approved-Path([string]$path,[string]$sha,[long]$max){
 if(-not $path -or -not [IO.Path]::IsPathFullyQualified($path) -or $sha -cnotmatch '^[a-f0-9]{64}$'){
  throw 'No pinned local October source.'
 }
 $item=Get-Item -LiteralPath $path
 if($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt $max -or
    ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
    (Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne $sha){
  throw 'Unverified October source component.'
 }
 $item.FullName
}
if($env:SIG_ACTIVA_TB7000_OCT_RESUME -cne '1'){throw 'October Preview dispatcher is not locally enabled.'}
$wrapper=Approved-Path $env:SIG_ACTIVA_TB7000_OCT_WRAPPER $env:SIG_ACTIVA_TB7000_OCT_WRAPPER_SHA256 2MB
$manifestFile=Approved-Path $env:SIG_ACTIVA_TB7000_COLLECTOR_MANIFEST $env:SIG_ACTIVA_TB7000_COLLECTOR_MANIFEST_SHA256 16384
$manifest=Get-Content -LiteralPath $manifestFile -Raw|ConvertFrom-Json
if($manifest.protocol -ne 1 -or $manifest.mode -cne 'SAP_LIVE' -or $manifest.release -cne 'ADIB_R1_TB7000_SCOPED_PILOT_V1' -or
   $manifest.fiscalYear -ne 2026 -or $manifest.fiscalPeriod -ne 10 -or $manifest.collector -cne 'Collect-Tb7000November2026.ps1'){
 throw 'Collector was not pinned for October Preview.'
}
$null=Approved-Path (Join-Path (Split-Path -Parent $manifestFile) $manifest.collector) $manifest.collectorSha256 2MB
$null=Approved-Path (Join-Path (Split-Path -Parent $wrapper) 'Validate-Tb7000Live.py') $manifest.validatorSha256 2MB
$null=Approved-Path $env:SIG_ACTIVA_TB7000_PYTHON $manifest.pythonSha256 50MB
if($ListSupportedPeriods){
 [pscustomobject]@{companyCode='7000';fiscalYear=2026;fiscalPeriod=10}
 return
}
$r=Get-Item -LiteralPath $RequestPath
if($r.PSIsContainer -or ($r.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $r.Length -gt 4096 -or
 $OriginalJobId -cnotmatch '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$' -or $r.Directory.Name -cne $OriginalJobId){
 throw 'Invalid original October job.'
}
$q=Get-Content -LiteralPath $r.FullName -Raw|ConvertFrom-Json
if($q.companyCode -cne '7000' -or ($q.fiscalYear -isnot [int] -and $q.fiscalYear -isnot [long]) -or
 ($q.fiscalPeriod -isnot [int] -and $q.fiscalPeriod -isnot [long]) -or $q.fiscalYear -ne 2026 -or $q.fiscalPeriod -ne 10){
 throw 'Unexpected October Preview scope.'
}
# Never forward cached month approvals into the capture/resume workflow.
foreach($key in 'SIG_ACTIVA_LOCAL_OCTOBER_7000','SIG_ACTIVA_TB7000_DMO_APPROVAL','SIG_ACTIVA_TB7000_DMO_APPROVAL_SHA256','SIG_ACTIVA_TB7000_GI_APPROVAL','SIG_ACTIVA_TB7000_GI_APPROVAL_SHA256'){
 [Environment]::SetEnvironmentVariable($key,$null,'Process')
}
$global:LASTEXITCODE=0
& $wrapper -RequestPath $r.FullName -WorkbookPath $WorkbookPath -SapProfilePath $SapProfilePath -StagePhase $StagePhase -OriginalJobId $OriginalJobId
exit $LASTEXITCODE
