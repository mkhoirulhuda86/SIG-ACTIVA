# Stage-gated bridge to the calibrated native SAP driver. Never a generic UI executor.
[CmdletBinding(DefaultParameterSetName='Check')]
param(
 [Parameter(Mandatory)][string]$ConfigPath,
 [Parameter(Mandatory)][string]$ConfigSha256,
 [Parameter(Mandatory,ParameterSetName='Check')][switch]$CheckConfiguration,
 [Parameter(Mandatory,ParameterSetName='Capture')][ValidateSet('SAP_CAPTURE')][string]$Stage,
 [Parameter(Mandatory,ParameterSetName='Capture')][string]$OriginalJobId,
 [Parameter(Mandatory,ParameterSetName='Capture')][string]$JobRoot,
 [Parameter(Mandatory,ParameterSetName='Capture')][string]$SapProfilePath
)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
function Pinned([string]$p,[string]$sha,[long]$limit=8MB){
 if(-not [IO.Path]::IsPathFullyQualified($p) -or $sha -cnotmatch '^[a-f0-9]{64}$'){throw 'Missing exact component pin.'}
 $f=Get-Item -LiteralPath $p
 if($f.PSIsContainer -or $f.Length -lt 1 -or $f.Length -gt $limit -or
    ($f.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
    (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne $sha){
  throw 'MB51 component hash did not match.'
 }
 return $f.FullName
}
$cfg=Get-Content -LiteralPath (Pinned $ConfigPath $ConfigSha256 65536) -Raw|ConvertFrom-Json
if($cfg.protocol -ne 1 -or $cfg.mode -cne 'TB7000_OCTOBER_PREVIEW_NO_GI' -or
 $cfg.scope.companyCode -cne '7000' -or $cfg.scope.fiscalYear -ne 2026 -or $cfg.scope.fiscalPeriod -ne 10 -or
 $cfg.calibrationStatus -cne 'NATIVE_DRIVER_VALIDATED' -or $cfg.layout -cne 'MB51_EN_MATDOC_ITEM_LAST_V1'){
 throw 'Exact calibrated Preview driver is not provisioned.'
}
$driver=Pinned $cfg.driverPath $cfg.driverSha256
$profile=Pinned $cfg.nativeMappingPath $cfg.nativeMappingSha256 65536
$python=Pinned $cfg.pythonPath $cfg.pythonSha256 50MB
$validator=Pinned $cfg.validatorPath $cfg.validatorSha256
$m1=Pinned $cfg.m1ValidatorPath $cfg.m1ValidatorSha256
$renderer=Pinned $cfg.formRendererPath $cfg.formRendererSha256
$adapter=Pinned $cfg.nativeAdibAdapterPath $cfg.nativeAdibAdapterSha256
if([IO.Path]::GetFileName($driver) -cne 'Read-Tb7000AdibMb51Native.ps1' -or
 [IO.Path]::GetFileName($python) -ine 'python.exe' -or
 [IO.Path]::GetFileName($validator) -cne 'Verify-Tb7000NoProductionGi.py' -or
 [IO.Path]::GetFileName($m1) -cne 'Validate-Tb7000Live.py' -or
 [IO.Path]::GetFileName($renderer) -cne 'Render-Tb7000VerifiedNoGi.py' -or
 [IO.Path]::GetFileName($adapter) -cne 'Tb7000-AdibFinal.ps1'){
 throw 'Unexpected native component identity.'
}
$nativeMapping=Get-Content -LiteralPath $profile -Raw|ConvertFrom-Json
if($nativeMapping.layout -cne $cfg.layout -or $nativeMapping.materialItemTechnicalName -cne 'ZEILE' -or
 $nativeMapping.poItemTechnicalName -cne 'EBELP' -or $nativeMapping.transaction -cne 'MB51' -or
 $nativeMapping.classicCountMethod -cne 'SAP_CLASSIC_LIST_STATUS' -or $nativeMapping.exportMethod -cne 'SAP_NATIVE_DETAIL_TSV'){
 throw 'Native delivery lacks verified material document item calibration.'
}
$commands=(Get-Command -Name $driver).Parameters
foreach($required in @('CheckConfiguration','MappingPath','RequestPath','SapProfilePath','EvidenceDirectory','RunNonce','OriginalJobId')){
 if(-not $commands.ContainsKey($required)){throw 'Native driver interface incomplete.'}
}
$verified=& $driver -CheckConfiguration -MappingPath $profile
if(@($verified).Count -ne 1 -or [string]$verified -cne 'MB51_ADIB_NATIVE_DRIVER_PINNED'){throw 'No independently verified native driver.'}
if($CheckConfiguration){
 [pscustomobject]@{driverSha256=[string]$cfg.driverSha256;layout=$cfg.layout}
 return
}
$r=Get-Item -LiteralPath $JobRoot
if(-not $r.PSIsContainer -or ($r.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
   $OriginalJobId -cnotmatch '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$' -or $r.Name -cne $OriginalJobId){
 throw 'Expected the original isolated Preview job.'
}
$request=Join-Path $r.FullName 'request.json'
$native=Join-Path $r.FullName 'tb7000-native'
$capFile=Join-Path $native 'verified-sap-capture.json'
$cap=Get-Content -LiteralPath $capFile -Raw|ConvertFrom-Json
if($cap.status -cne 'SAP_CAPTURE_VERIFIED' -or $cap.nonce -cnotmatch '^[a-f0-9]{32}$' -or
   $cap.companyCode -cne '7000' -or $cap.fiscalYear -ne 2026 -or $cap.fiscalPeriod -ne 10 -or
   (Get-FileHash -LiteralPath $request -Algorithm SHA256).Hash.ToLowerInvariant() -cne $cap.requestSha256){
 throw 'Original capture has not been verified.'
}
foreach($name in @('mb51-native-receipt.json','mb51-native-driver-observation.json','MB51.native.tsv')){
 if(Test-Path -LiteralPath (Join-Path $native $name)){throw 'A new SAP capture cannot replace native bytes.'}
}
& $driver -MappingPath $profile -RequestPath $request -SapProfilePath $SapProfilePath -EvidenceDirectory $native -RunNonce ([string]$cap.nonce) -OriginalJobId $OriginalJobId | Out-Null
# Driver must restore the original Easy Access session itself. No second worker
# or SAP login, and it must stop rather than accept any security prompt.
$driverObservation=Join-Path $native 'mb51-native-driver-observation.json'
$obs=Get-Content -LiteralPath $driverObservation -Raw|ConvertFrom-Json
if($obs.nativeMappingSha256 -cne $cfg.nativeMappingSha256 -or $obs.materialItemTechnicalName -cne 'ZEILE' -or
 $obs.poItemTechnicalName -cne 'EBELP' -or $obs.easyAccessRestored -isnot [bool] -or -not $obs.easyAccessRestored -or
 $obs.nativeTitle -cne 'Material Document List' -or $obs.file -cne 'MB51.native.tsv' -or
 ($obs.nativeCount -isnot [int] -and $obs.nativeCount -isnot [long]) -or $obs.nativeCount -lt 1 -or $obs.nativeCount -gt 300 -or
 $obs.nativeCollectorProcess -cne 'SAP_GUI_SCRIPTING' -or
 $obs.nativeNonce -cne $cap.nonce -or $obs.jobId -cne $OriginalJobId -or
 $obs.material -cne '112-100-0010' -or $obs.plant -cne '7702' -or $obs.companyCode -cne '7000' -or
 $obs.postingFrom -cne '2026-10-01' -or $obs.postingTo -cne '2026-10-31' -or
 $obs.movementSelection -cne 'ALL' -or $obs.selectorsVerified -isnot [bool] -or -not $obs.selectorsVerified -or
 $obs.nativeCountCaption -cne 'Records passed Position' -or $obs.nativeFormat -cne 'Spreadsheet'){
 throw 'Native SAP driver did not prove content, scope, material item and complete result.'
}
$artifact=Get-Item -LiteralPath (Join-Path $native $obs.file)
$proofRaw=(Get-FileHash -LiteralPath $artifact.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
if($obs.nativeExportSha256 -cne $proofRaw){throw 'Original SAP export bytes changed.'}
& $python -I $validator 'check-native-export' $artifact.FullName ([string]$obs.nativeCount) | Out-Null
if($LASTEXITCODE -ne 0){throw 'Unverified native SAP export.'}
$receipt=[ordered]@{protocol=1;jobId=$OriginalJobId;nonce=$cap.nonce;scope=$cfg.scope;
 transaction='MB51';material=$obs.material;plant=$obs.plant;postingFrom=$obs.postingFrom;postingTo=$obs.postingTo;
 movementSelection='ALL';selectionVerified=$true;exportComplete=$true;
 countMethod='SAP_CLASSIC_LIST_STATUS';collectorSha256=$cfg.driverSha256;
 exportMethod='SAP_NATIVE_DETAIL_TSV';nativeLayout=$cfg.layout;nativeCount=$obs.nativeCount;file=$obs.file;sha256=$proofRaw}
$target=[IO.File]::Open((Join-Path $native 'mb51-native-receipt.json'),[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
try{$bytes=[Text.Encoding]::UTF8.GetBytes(($receipt|ConvertTo-Json -Depth 10 -Compress));$target.Write($bytes,0,$bytes.Length)}finally{$target.Dispose()}
# Output only minimized proof and require fresh original native files.
& $python -I $validator 'recompute' $r.FullName $OriginalJobId '2026' '10' $driver $cfg.driverSha256 $m1 $cfg.m1ValidatorSha256
if($LASTEXITCODE -ne 0){throw 'MB51/M1/KOB1 same-job proof did not reconcile.'}
