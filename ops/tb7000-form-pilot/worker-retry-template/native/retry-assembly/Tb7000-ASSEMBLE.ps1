[CmdletBinding()]
param(
 [Parameter(Mandatory)][string]$RequestPath,
 [Parameter(Mandatory)][string]$SapProfilePath,
 [Parameter(Mandatory)][string]$EvidenceDirectory,
 [Parameter(Mandatory)][string]$RunNonce,
 [Parameter(Mandatory)][string]$ModuleReceiptPath,
 [Parameter(Mandatory)][long]$JobStartedEpoch,
 [switch]$Preflight,
 [string]$FormSnapshotPath,
 [string]$OriginalJobId
)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$job=Get-Content -LiteralPath $RequestPath -Raw|ConvertFrom-Json
$request=Get-Item -LiteralPath $RequestPath
$root=Get-Item -LiteralPath $EvidenceDirectory
if(-not $IsWindows -or $job.companyCode -cne '7000' -or ($job.fiscalYear -isnot [int] -and $job.fiscalYear -isnot [long]) -or ($job.fiscalPeriod -isnot [int] -and $job.fiscalPeriod -isnot [long]) -or $job.fiscalYear -lt 2000 -or $job.fiscalYear -gt 2099 -or $job.fiscalPeriod -lt 2 -or $job.fiscalPeriod -gt 12 -or
 -not $root.PSIsContainer -or ($root.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
 $root.Parent.FullName -ine $request.DirectoryName -or $root.Name -cne 'tb7000-native' -or $RunNonce -cnotmatch '^[a-f0-9]{32}$' -or
 $ModuleReceiptPath -ine (Join-Path $root.FullName 'ASSEMBLE-module.json') -or (Test-Path -LiteralPath $ModuleReceiptPath)){
 throw 'Invalid isolated R1 assembly scope.'
}

$year=[int]$job.fiscalYear
$period=[int]$job.fiscalPeriod

function Confirm-Input([string]$file,[string]$pin,[int]$max){
 if(-not $file -or $pin -cnotmatch '^[a-f0-9]{64}$'){throw 'Pinned R1 assembly input not provisioned.'}
 $p=Get-Item -LiteralPath $file
 if($p.PSIsContainer -or ($p.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $p.Length -lt 1 -or $p.Length -gt $max -or
  (Get-FileHash -LiteralPath $p.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne $pin){
  throw 'R1 assembly input failed integrity verification.'
 }
 return $p.FullName
}
$template=Confirm-Input $env:SIG_ACTIVA_TB7000_R1_TEMPLATE $env:SIG_ACTIVA_TB7000_R1_TEMPLATE_SHA256 25MB
$usingForm=-not [string]::IsNullOrWhiteSpace($FormSnapshotPath)
if($usingForm){
 if($Preflight -or $year -ne 2026 -or $period -ne 10 -or
   $OriginalJobId -cnotmatch '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$' -or
   [IO.Path]::GetFullPath($FormSnapshotPath) -ine (Join-Path $request.DirectoryName 'form-resume.json')){
   throw 'Wrong staging form or original job.'
 }
} else {
 $approvedPriceFile=Confirm-Input $env:SIG_ACTIVA_TB7000_DMO_APPROVAL $env:SIG_ACTIVA_TB7000_DMO_APPROVAL_SHA256 16KB
 $prices=Get-Content -LiteralPath $approvedPriceFile -Raw|ConvertFrom-Json
 if($prices.purpose -cne 'APPROVED_PRODUCTION_DMO' -or $prices.companyCode -cne '7000' -or
  $prices.fiscalYear -ne $year -or $prices.fiscalPeriod -ne $period -or @($prices.prices).Count -ne 2){
  throw 'No approved, complete production price evidence for the selected month.'
 }
}
$pins=@{
 'Read-Tb7000FormResume.py'='44e09e885485f1b37e0355cf777df0beb2425d32739f8e9a191f144305e5d00b'
 'Build-Tb7000R1BeforeCalc.py'='ce8b9e182109eb2bdec02a84ced2821914ead83d62331040de27b4e1eaed3653'
 'Render-Tb7000VerifiedNoGi.py'='02f3d724620b1ee07f5d42fa68e20e48784b9b131ff246d21d5b9bf89c00ebbb'
 'Verify-Tb7000NoProductionGi.py'='be1bf0452944789c8d68b10341436c190153c864fe1dbf1b5a3c334f149d9737'
 'Tb7000ReusableTemplate.py'='89a5b4bc3f6f6899564b96751ea4f7da48c8cef63e0e9e5b79ec04b32092fdd8'
 'Prepare-Tb7000R1Template.py'='d0606ff5f3bade55b24af563ebc504edee318f58f673ccc8ca8165b2c499c817'
 'Validate-Tb7000Live.py'='6c2eb8675747ef8e8019f3a878af7b75aa446207038a10921399e8024c9257db'
 'Stage-Tb7000Sources.py'='3e4f72d1a7d423674866901041e9aa582aa52bcf029a10a08f2fdce7178d5d76'
 'Prepare-Tb7000R1Core.py'='790b5a2e12b267ffe7f671bab19ac1569d8aa072084fbedf15181f62ddea9722'
 'Plan-Tb7000R1NativeCells.py'='11fb7b59c79ba25391b70a1f06576df902b5d29f6d56f6f683f1412f1fa9c1e6'
 'Plan-Tb7000R1CcCells.py'='18fc82297d431cfef222af0f2357187540871fb8b816cdffe1f917dd57a8cc32'
 'Validate-Tb7000CcNative.py'='810946a63f5ef3c64a55deb76dedb7b44dbba9af8118f2c74197415224b4e196'
 'Plan-Tb7000R1Support.py'='8e36dca75628b6d98d358178810cd647ee52451591b4bb24ead93908ef7733dd'
 'Validate-Tb7000ClinkerNative.py'='3ce142ea97bdb5e7b2c8b24fb7cfdfb0a401dbd4e21a33e2e3e1029ef13de16a'
 'Read-Tb7000Fbl3n.py'='4a67c4a696ad26bcff0058790dcf21fee565b27f676ac986ed9a107b700b2f1d'
 'Read-Tb7000CoalKob1.py'='48e4837eb9ae1362375068960fc027cc2d97726fa80ff05b0cba3f26c45436eb'
 'Plan-Tb7000R1Coal.py'='6ea1e47d7e7e4f6cf14d509651134d9e781a5eb6742cc6c2cee840b29d4b8930'
 'Plan-Tb7000R1Oa.py'='5c658f04ff8c22089900beeeecb5823c60749a3e55049892f4e752d0362e49da'
}
foreach($entry in $pins.GetEnumerator()){
 $null=Confirm-Input (Join-Path $PSScriptRoot $entry.Key) $entry.Value 250KB
}
$python=$env:SIG_ACTIVA_TB7000_PYTHON
if($usingForm){
 & $python -I (Join-Path $PSScriptRoot 'Build-Tb7000R1BeforeCalc.py') '--form-resume' $root.FullName $RunNonce $JobStartedEpoch $template $env:SIG_ACTIVA_TB7000_R1_TEMPLATE_SHA256 $FormSnapshotPath $OriginalJobId
} else {
 & $python -I (Join-Path $PSScriptRoot 'Build-Tb7000R1BeforeCalc.py') '--preflight' $template $env:SIG_ACTIVA_TB7000_R1_TEMPLATE_SHA256 $approvedPriceFile $env:SIG_ACTIVA_TB7000_DMO_APPROVAL_SHA256 $year $period
 if($LASTEXITCODE -ne 0){throw 'Exact monthly DMO/GI or R1 template did not pass finalization checks.'}
 if($Preflight){return}
 & $python -I (Join-Path $PSScriptRoot 'Build-Tb7000R1BeforeCalc.py') $root.FullName $RunNonce $JobStartedEpoch $template $env:SIG_ACTIVA_TB7000_R1_TEMPLATE_SHA256 $approvedPriceFile $env:SIG_ACTIVA_TB7000_DMO_APPROVAL_SHA256 $year $period
}
if($LASTEXITCODE -ne 0){throw 'R1 formula workbook could not be assembled from this job.'}
$draft=Join-Path $root.FullName 'R1-ready-for-recalc.xlsx'
$result=Join-Path $root.FullName 'result.xlsx'
if(-not (Test-Path -LiteralPath $draft -PathType Leaf) -or (Test-Path -LiteralPath $result)){throw 'Invalid current assembly output.'}

$excel=$null
$book=$null
$owns=$false
try {
 $excel=New-Object -ComObject Excel.Application
 if([int]$excel.Workbooks.Count -ne 0){throw 'Excel recalculation instance contains unrelated workbooks.'}
 $owns=$true
 # No external data refresh/link update, no security configuration changes.
 $book=$excel.Workbooks.Open($draft,0,$false)
 if($book.ReadOnly -or [int]$excel.Workbooks.Count -ne 1){throw 'Excel did not open the isolated draft for recalculation.'}
 if([int]$book.Connections.Count -ne 0){throw 'R1 draft has an external data connection.'}
 $excel.CalculateFullRebuild()
 if([int]$excel.CalculationState -ne 0){throw 'Workbook recalculation did not finish.'}
 $book.Save()
 $book.Close($false)
 [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($book)
 $book=$null
} finally {
 if($null -ne $book){
  try{$book.Close($false)}catch{}
  [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($book)
 }
 if($null -ne $excel){
  if($owns -and [int]$excel.Workbooks.Count -eq 0){try{$excel.Quit()}catch{}}
  [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($excel)
 }
}
& $python -I (Join-Path $PSScriptRoot 'Validate-Tb7000Live.py') '--recalculated' $draft
if($LASTEXITCODE -ne 0){throw 'Recalculated R1 audit checks failed; nothing uploaded.'}
[IO.File]::Move($draft,$result)
$proof=@{nonce=$RunNonce;workbookSha256=(Get-FileHash -LiteralPath $result -Algorithm SHA256).Hash.ToLowerInvariant()}
[IO.File]::WriteAllText($ModuleReceiptPath,($proof|ConvertTo-Json -Compress))
