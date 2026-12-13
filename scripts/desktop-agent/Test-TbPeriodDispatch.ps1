# Synthetic: no SAP, rest server, production credentials, or installed agent changes.
$ErrorActionPreference='Stop'
$driver=Join-Path $PSScriptRoot 'Run-TbSapLiveAdapter.ps1'
$temp=Join-Path ([IO.Path]::GetTempPath()) ('sig-tb-period-test-'+[Guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $temp
$keys=@('SIG_ACTIVA_TB_SAP_LIVE_MANIFEST','SIG_ACTIVA_TB7000_DMO_APPROVAL','SIG_ACTIVA_TB7000_DMO_APPROVAL_SHA256','SIG_ACTIVA_TB7000_GI_APPROVAL','SIG_ACTIVA_TB7000_GI_APPROVAL_SHA256')
$prev=@{}
foreach($k in $keys){$prev[$k]=[Environment]::GetEnvironmentVariable($k,'Process')}
function JsonFile($name,$obj){
 $file=Join-Path $temp $name
 [IO.File]::WriteAllText($file,(ConvertTo-Json -InputObject $obj -Depth 9))
 $file
}
function Sha($file){(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()}
function Require([bool]$ok,[string]$name){if(-not $ok){throw ('FAIL '+$name)}; 'PASS '+$name}
try{
 $baseline=Join-Path $temp 'Tb7000-November.ps1'
 [IO.File]::WriteAllText($baseline,"throw 'Baseline fixture should never be run'")
 $wrapper=Join-Path $temp 'Tb7000-Multi.ps1'
 $fake=@'
param($RequestPath,$WorkbookPath,$SapProfilePath)
$ErrorActionPreference='Stop'
$doc=Get-Content -LiteralPath $RequestPath -Raw|ConvertFrom-Json
$dmo=Get-Content -LiteralPath $env:SIG_ACTIVA_TB7000_DMO_APPROVAL -Raw|ConvertFrom-Json
if($dmo.fiscalPeriod -ne $doc.fiscalPeriod -or $dmo.fiscalYear -ne $doc.fiscalYear -or $env:SIG_ACTIVA_TB7000_GI_APPROVAL){throw 'Fixture received wrong monthly input'}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=[IO.Compression.ZipFile]::Open($WorkbookPath,[IO.Compression.ZipArchiveMode]::Create)
try{
 foreach($file in @('xl/workbook.xml','[Content_Types].xml','extra.txt')){
  $e=$zip.CreateEntry($file,[IO.Compression.CompressionLevel]::NoCompression)
  $st=$e.Open()
  try{$bytes=[byte[]]::new(1600);$st.Write($bytes,0,$bytes.Length)}finally{$st.Dispose()}
 }
}finally{$zip.Dispose()}
'@
 [IO.File]::WriteAllText($wrapper,$fake)
 $nov=JsonFile 'nov.json' @{purpose='APPROVED_PRODUCTION_DMO';companyCode='7000';fiscalYear=2026;fiscalPeriod=11;prices=@(1,2)}
 $dec=JsonFile 'dec.json' @{purpose='APPROVED_PRODUCTION_DMO';companyCode='7000';fiscalYear=2026;fiscalPeriod=12;prices=@(1,2)}
 $env:SIG_ACTIVA_TB7000_DMO_APPROVAL=$nov; $env:SIG_ACTIVA_TB7000_DMO_APPROVAL_SHA256=Sha $nov
 $env:SIG_ACTIVA_TB7000_GI_APPROVAL='fixture-november-only'
 $env:SIG_ACTIVA_TB7000_GI_APPROVAL_SHA256=('b'*64)
 $base=@{script='Tb7000-November.ps1';sha256=(Sha $baseline)}
 $decEntry=@{companyCode='7000';fiscalYear=2026;fiscalPeriod=12;dmo=@{file='dec.json';sha256=(Sha $dec)};gi=@{mode='NONE'}}
 $crossPeriod=@{companyCode='7000';fiscalYear=2027;fiscalPeriod=1;dmo=@{file='dec.json';sha256=(Sha $dec)};gi=@{mode='NONE'}}
 $unsignedGi=@{companyCode='7000';fiscalYear=2026;fiscalPeriod=10;dmo=@{file='dec.json';sha256=(Sha $dec)};gi=@{mode='PINNED'}}
 $config=@{protocol=1;mode='SAP_LIVE';companies=@{'7000'=$base}}
 $env:SIG_ACTIVA_TB_SAP_LIVE_MANIFEST=JsonFile 'manifest.json' $config
 $before=@(& $driver -ListSupportedPeriods)
 Require ($before.Count -eq 1 -and $before[0].fiscalPeriod -eq 11) 'Legacy November is preserved'
 $config.periodAware=@{'7000'=@{script='Tb7000-Multi.ps1';sha256=(Sha $wrapper);periods=@($decEntry,$crossPeriod,$unsignedGi)}}
 $null=JsonFile 'manifest.json' $config
 $valid=@(& $driver -ListSupportedPeriods)
 Require ($valid.Count -eq 2 -and $valid[1].fiscalPeriod -eq 12) 'Only verified month is advertised, cross-month file refused'
 $req=JsonFile 'request.json' @{companyCode='7000';fiscalYear=2026;fiscalPeriod=12}
 $prof=JsonFile 'profile.json' @{fixture=$true}
 $out=Join-Path $temp 'workbook.xlsx'
 & $driver -RequestPath $req -WorkbookPath $out -SapProfilePath $prof
 Require ((Test-Path -LiteralPath $out) -and $env:SIG_ACTIVA_TB7000_DMO_APPROVAL -ceq $nov -and $env:SIG_ACTIVA_TB7000_GI_APPROVAL -ceq 'fixture-november-only') 'December dispatch accepts only December DMO and restores environment'
 [IO.File]::AppendAllText($dec,' ')
 $changed=@(& $driver -ListSupportedPeriods)
 Require ($changed.Count -eq 1 -and $changed[0].fiscalPeriod -eq 11) 'Tampered DMO is withdrawn'
}finally{
 foreach($k in $keys){[Environment]::SetEnvironmentVariable($k,$prev[$k],'Process')}
 # The fixture directory contains only these synthetic files.
 foreach($file in @('Tb7000-November.ps1','Tb7000-Multi.ps1','nov.json','dec.json','manifest.json','request.json','profile.json','workbook.xlsx')){
  Remove-Item -LiteralPath (Join-Path $temp $file) -ErrorAction SilentlyContinue
 }
 Remove-Item -LiteralPath $temp -ErrorAction SilentlyContinue
}
