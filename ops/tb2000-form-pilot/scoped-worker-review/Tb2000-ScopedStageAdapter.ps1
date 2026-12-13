[CmdletBinding(DefaultParameterSetName='List')]
param(
 [Parameter(Mandatory,ParameterSetName='List')][switch]$ListSupportedPeriods,
 [Parameter(Mandatory,ParameterSetName='Preflight')][switch]$Preflight,
 [Parameter(Mandatory,ParameterSetName='Extract')][string]$RequestPath,
 [Parameter(Mandatory,ParameterSetName='Extract')][string]$WorkbookPath,
 [Parameter(Mandatory,ParameterSetName='Extract')][string]$SapProfilePath
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
function GoodFile([string]$file,[string]$pin){
 $item=Get-Item -LiteralPath $file
 if($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
    $pin -cnotmatch '^[a-f0-9]{64}$' -or
    (Get-FileHash -LiteralPath $item.FullName).Hash.ToLowerInvariant() -cne $pin){throw 'Unverified scoped TB2000 package file.'}
 return $item.FullName
}
$manifest=GoodFile (Join-Path $PSScriptRoot 'package-scope.json') '9c8e771cdb4a15e4217d07d580aa2aa26832e0163d4aa7c35cd1d7be4146ce99'
$m=Get-Content -LiteralPath $manifest -Raw|ConvertFrom-Json -AsHashtable
if($m.protocol -ne 1 -or $m.mode -cne 'SAP_LIVE' -or $m.companyCode -cne '2000' -or
   $m.monthPolicy -cne 'YTD_SAME_FISCAL_YEAR_MONTH_02_TO_12'){throw 'Invalid TB2000 manifest policy.'}
foreach($pair in $m.files.GetEnumerator()){
 if($pair.Key -cnotmatch '^[a-zA-Z0-9-]+\.(ps1|py|vbs)$'){throw 'Unknown fixed filename.'}
 $null=GoodFile (Join-Path $PSScriptRoot $pair.Key) $pair.Value
}
$grant=$env:SIG_ACTIVA_TB2000_STAGE_SCOPE
if($grant -cnotmatch '^(20[0-9]{2}|2100)-(0[2-9]|1[0-2])$'){throw 'TB2000 exact stage grant is required.'}
$yy=[int]$grant.Substring(0,4)
$mm=[int]$grant.Substring(5,2)
if($Preflight){[pscustomobject]@{status='TB2000_SCOPED_LOCAL_PACKAGE_PRECHECK_OK';companyCode='2000';fiscalYear=$yy;fiscalPeriod=$mm;nativeRun=$false};return}
if($ListSupportedPeriods){[pscustomobject]@{companyCode='2000';fiscalYear=$yy;fiscalPeriod=$mm};return}
$r=Get-Item -LiteralPath $RequestPath
if($r.PSIsContainer -or ($r.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
   $r.Length -gt 4096 -or $r.Name -cne 'request.json' -or $r.Directory.Name -cnotmatch '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$'){
 throw 'Invalid isolated scoped TB2000 job directory.'
}
$q=Get-Content -LiteralPath $r.FullName -Raw|ConvertFrom-Json
if($q.companyCode -isnot [string] -or $q.companyCode -cne '2000' -or
  ($q.fiscalYear -isnot [int] -and $q.fiscalYear -isnot [long]) -or
  ($q.fiscalPeriod -isnot [int] -and $q.fiscalPeriod -isnot [long]) -or $q.fiscalYear -ne $yy -or $q.fiscalPeriod -ne $mm){
 throw 'Expected exact requested scoped TB2000 company and period.'
}
if([IO.Path]::GetFullPath($WorkbookPath) -ine (Join-Path $r.DirectoryName 'workbook.xlsx') -or
   (Test-Path -LiteralPath $WorkbookPath)){
 throw 'Expected absent workbook in same job folder.'
}
if($env:SIG_ACTIVA_TB2000_STAGE_CAPTURE_SCOPE -cne $grant){throw 'Actual scoped TB2000 capture not enabled; no SAP action attempted.'}
& (Join-Path $PSScriptRoot 'Tb2000-PeriodAware.ps1') -RequestPath $r.FullName -WorkbookPath $WorkbookPath -SapProfilePath $SapProfilePath
