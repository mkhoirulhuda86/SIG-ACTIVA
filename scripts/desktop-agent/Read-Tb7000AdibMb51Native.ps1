[CmdletBinding(DefaultParameterSetName='Check')]
param(
 [Parameter(Mandatory,ParameterSetName='Check')][switch]$CheckConfiguration,
 [Parameter(Mandatory)][string]$MappingPath,
 [Parameter(Mandatory,ParameterSetName='Capture')][string]$RequestPath,
 [Parameter(Mandatory,ParameterSetName='Capture')][string]$SapProfilePath,
 [Parameter(Mandatory,ParameterSetName='Capture')][string]$EvidenceDirectory,
 [Parameter(Mandatory,ParameterSetName='Capture')][ValidatePattern('^[a-f0-9]{32}$')][string]$RunNonce,
 [Parameter(Mandatory,ParameterSetName='Capture')][ValidatePattern('^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$')][string]$OriginalJobId
)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
function CleanFile([string]$path,[long]$cap){
 $f=Get-Item -LiteralPath $path
 if($f.PSIsContainer -or ($f.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $f.Length -lt 1 -or $f.Length -gt $cap){throw 'Invalid native component or artifact.'}
 return $f
}
function Sha($file){(Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()}
$mf=CleanFile $MappingPath 65536
$m=[IO.File]::ReadAllText($mf.FullName)|ConvertFrom-Json
if($m.layout -cne 'MB51_EN_MATDOC_ITEM_LAST_V1' -or $m.materialItemTechnicalName -cne 'ZEILE' -or $m.poItemTechnicalName -cne 'EBELP' -or $m.transaction -cne 'MB51' -or $m.classicCountMethod -cne 'SAP_CLASSIC_LIST_STATUS' -or $m.exportMethod -cne 'SAP_NATIVE_DETAIL_TSV'){
 throw 'Native mapping is not the calibrated layout.'
}
$core=CleanFile (Join-Path $PSScriptRoot 'Read-Tb7000AdibMb51Classic.vbs') 65536
if($m.classicScriptSha256 -cnotmatch '^[a-f0-9]{64}$' -or (Sha $core) -cne $m.classicScriptSha256){throw 'Native classic script hash mismatch.'}
if($CheckConfiguration){'MB51_ADIB_NATIVE_DRIVER_PINNED';return}
$request=CleanFile $RequestPath 4096
$scope=[IO.File]::ReadAllText($request.FullName)|ConvertFrom-Json
if($scope.companyCode -cne '7000' -or $scope.fiscalYear -ne 2026 -or $scope.fiscalPeriod -ne 10){throw 'Only exact TB7000 October canary is allowed.'}
$n=Get-Item -LiteralPath $EvidenceDirectory
if(-not $n.PSIsContainer -or ($n.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $n.Name -cne 'tb7000-native' -or
 $n.Parent.Name -cne $OriginalJobId -or $request.DirectoryName -cne $n.Parent.FullName -or ($n.Parent.Attributes -band [IO.FileAttributes]::ReparsePoint)){
 throw 'Native directory is not in the original scoped job.'
}
$marker=CleanFile (Join-Path $n.FullName 'verified-sap-capture.json') (128KB)
$c=[IO.File]::ReadAllText($marker.FullName)|ConvertFrom-Json
if($c.status -cne 'SAP_CAPTURE_VERIFIED' -or $c.nonce -cne $RunNonce -or $c.requestSha256 -cne (Sha $request)){
 throw 'Cannot use a different original SAP capture.'
}
$tsv=Join-Path $n.FullName 'MB51.native.tsv'
$out=Join-Path $n.FullName 'mb51-native-driver-observation.json'
if((Test-Path -LiteralPath $tsv) -or (Test-Path -LiteralPath $out)){throw 'Existing native evidence cannot be replaced.'}
$p=[IO.File]::ReadAllText((CleanFile $SapProfilePath 65536).FullName)|ConvertFrom-Json
if([string]$p.system -cnotmatch '^[A-Z0-9]{3}$' -or [string]$p.client -cnotmatch '^[0-9]{3}$' -or [string]$p.sapUser -cnotmatch '^[A-Za-z0-9@_.-]{1,128}$'){
 throw 'No exact existing SAP session profile.'
}
# Resolve Windows Script Host directly. This does not launch or log into SAP.
$cscript=Join-Path ([Environment]::GetFolderPath('System')) 'cscript.exe'
$lines=@(& $cscript '//nologo' '//T:75' $core.FullName ([string]$p.system) ([string]$p.client) ([string]$p.sapUser) $n.FullName 2>&1)
if($LASTEXITCODE -ne 0 -or $lines -cnotcontains 'EASY_ACCESS_RESTORED' -or $lines -cnotcontains 'MB51_NATIVE_EXPORT_WRITTEN' -or
 $lines -cnotcontains 'MB51_FILTER_READBACK=PASS' -or $lines -cnotcontains 'MB51_MOVEMENT_MULTI_EMPTY'){
 $codes=@($lines|Where-Object {$_ -is [string] -and $_ -cmatch '^[A-Z0-9_]{4,100}$'})
 throw ('Native MB51 capture not verified: '+($codes -join ', '))
}
$ct=@($lines|Where-Object {$_ -is [string] -and $_ -cmatch '^MB51_NATIVE_RECORDS_PASSED_POSITION=[0-9]{1,3}$'})
if($ct.Count -ne 1){throw 'Native count missing or ambiguous.'}
$count=[int]($ct[0] -creplace '^MB51_NATIVE_RECORDS_PASSED_POSITION=','')
if($count -lt 1 -or $count -gt 300){throw 'Native count is outside validated range.'}
$f=CleanFile $tsv (2MB)
$obs=[ordered]@{
 nativeMappingSha256=(Sha $mf);materialItemTechnicalName='ZEILE';poItemTechnicalName='EBELP';easyAccessRestored=$true
 nativeTitle='Material Document List';file=$f.Name;nativeCount=$count;nativeCollectorProcess='SAP_GUI_SCRIPTING'
 nativeNonce=$RunNonce;jobId=$OriginalJobId;material='112-100-0010';plant='7702';companyCode='7000'
 postingFrom='2026-10-01';postingTo='2026-10-31';movementSelection='ALL';selectorsVerified=$true
 nativeCountCaption='Records passed Position';nativeFormat='Spreadsheet';nativeExportSha256=(Sha $f)
}
$target=[IO.File]::Open($out,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
try{$bytes=[Text.Encoding]::UTF8.GetBytes(($obs|ConvertTo-Json -Depth 6 -Compress));$target.Write($bytes,0,$bytes.Length)}finally{$target.Dispose()}
