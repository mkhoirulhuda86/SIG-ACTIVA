[CmdletBinding()]
param(
 [Parameter(Mandatory)][string]$RequestPath,
 [Parameter(Mandatory)][string]$WorkbookPath,
 [Parameter(Mandatory)][string]$SapProfilePath
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if($PSVersionTable.PSVersion.Major -lt 7){throw 'TB 2000 live requires the approved PowerShell 7 runtime.'}
$job=Get-Content -LiteralPath $RequestPath -Raw|ConvertFrom-Json
if($job.companyCode -cne '2000' -or
 ($job.fiscalYear -isnot [int] -and $job.fiscalYear -isnot [long]) -or $job.fiscalYear -lt 2000 -or $job.fiscalYear -gt 2100 -or
 ($job.fiscalPeriod -isnot [int] -and $job.fiscalPeriod -isnot [long]) -or $job.fiscalPeriod -lt 2 -or $job.fiscalPeriod -gt 12){
 throw 'TB 2000 requires a validated fiscal period from 2 through 12.'
}
$yy=[string][int]$job.fiscalYear
$pp=[string][int]$job.fiscalPeriod
$dir=(Get-Item -LiteralPath $RequestPath).Directory.FullName
if([IO.Path]::GetFullPath($WorkbookPath) -ine (Join-Path $dir 'workbook.xlsx') -or (Test-Path -LiteralPath $WorkbookPath)){
 throw 'Expected a new workbook in the exact queue job folder.'
}
$profile=Get-Content -LiteralPath $SapProfilePath -Raw|ConvertFrom-Json
if($profile.system -cnotmatch '^[A-Z0-9]{3}$' -or $profile.client -cnotmatch '^\d{3}$' -or [string]::IsNullOrWhiteSpace($profile.sapUser)){
 throw 'Invalid approved SAP profile.'
}
if(-not $env:SIG_ACTIVA_TB2000_ADIB_ROOT -or -not $env:SIG_ACTIVA_TB2000_PYTHON){
 throw 'Private Adib package and local Python/openpyxl must already be provisioned.'
}
$adib=(Get-Item -LiteralPath $env:SIG_ACTIVA_TB2000_ADIB_ROOT).FullName
$python=(Get-Item -LiteralPath $env:SIG_ACTIVA_TB2000_PYTHON).FullName
if([IO.Path]::GetFileName($python) -ine 'python.exe'){throw 'Expected the verified local Python executable.'}
& $python -c 'import openpyxl'
if($LASTEXITCODE -ne 0){throw 'Missing local OpenXML workbook adapter.'}
$pin=Get-Content -LiteralPath (Join-Path $adib 'tb2000-input-hashes.json') -Raw|ConvertFrom-Json
$runtimePath=Join-Path $adib 'runtime\sap_pull_runtime.vbs'
$processorPath=Join-Path $adib 'tb_processor.ps1'
$templatePath=Join-Path $adib 'TB_TEMPLATE_2000.xlsx'
foreach($component in @(@{p=$runtimePath;h=$pin.runtimeSha256},@{p=$processorPath;h=$pin.processorSha256},@{p=$templatePath;h=$pin.templateSha256})){
 if($component.h -cnotmatch '^[a-f0-9]{64}$' -or (Get-FileHash -LiteralPath $component.p -Algorithm SHA256).Hash.ToLowerInvariant() -cne $component.h){
  throw 'Unverified Adib runtime, processor or template.'
 }
}
$cc=Join-Path $PSScriptRoot 'Export-Tb2000CcNative.vbs'
$prepare=Join-Path $PSScriptRoot 'Prepare-Tb2000Inputs.py'
$normalize=Join-Path $PSScriptRoot 'Normalize-Tb2000Excel.py'
$capture=Join-Path $PSScriptRoot 'Isolate-Tb2000ExcelCapture.py'
foreach($helper in @($cc,$prepare,$normalize,$capture)){if(-not (Test-Path -LiteralPath $helper -PathType Leaf)){throw 'Incomplete TB 2000 adapter bundle.'}}
$helperPins=@(
@{Path=$cc;Hash='2224e5cdfb1ab4511ba6da304cfcab33374e17d019a9fe67816126fb111a2320'},
@{Path=$prepare;Hash='e182f15d31c8a9696ae924fcf6c8da64bd04367f63b52fbf24302544c5395a0c'},
@{Path=$normalize;Hash='d104ce39d57fe2c471946aed7496b38c7f1053ca83093c547bf3e764124a7e6b'},
@{Path=$capture;Hash='eb867e3b57e32ed680b0e401388c90ff62ca8662eeff550a0ba78159ef5c6b33'}
)
foreach($h in $helperPins){if((Get-FileHash -LiteralPath $h.Path).Hash.ToLowerInvariant() -cne $h.Hash){throw 'Unverified TB 2000 native helper.'}}
$cscript=Join-Path $env:WINDIR 'System32\cscript.exe'
$work=Join-Path $dir 'tb2000-native'
if(Test-Path -LiteralPath $work){throw 'The TB source folder already exists.'}
$raw=Join-Path $work 'raw-tb-attempt'
$null=New-Item -Path $raw -ItemType Directory -Force
$scopeVars=@{}
foreach($key in @('TB_TEST_SID','TB_TEST_CLIENT','TB_TEST_USER','TEMP','TMP')){$scopeVars[$key]=[Environment]::GetEnvironmentVariable($key,'Process')}
try {
 $env:TB_TEST_SID=[string]$profile.system
 $env:TB_TEST_CLIENT=[string]$profile.client
 $env:TB_TEST_USER=[string]$profile.sapUser
 # The queue worker already holds the one Windows SAP runner mutex.
 & $cscript '//nologo' '//T:460' $cc $work $yy $pp
 if($LASTEXITCODE -ne 0){throw 'Native ADUM, PASAR or derivative export did not finish. No output was submitted.'}
 $run=Join-Path $raw 'run-financial-statement-readonly.vbs'
 & $python $capture $runtimePath $run
 if($LASTEXITCODE -ne 0){throw 'The pinned financial statement export could not be isolated.'}
 & $cscript '//nologo' '//T:240' $run $yy $pp $raw 'TB'
 if($LASTEXITCODE -ne 0){throw 'Native financial statement extraction did not finish. No output was submitted.'}
 & $python $prepare $work $adib $yy $pp
 if($LASTEXITCODE -ne 0){throw 'A fresh SAP source failed period or subtotal validation.'}
 $scratch=Join-Path $raw 'processor-scratch'
 $null=New-Item -Path $scratch -ItemType Directory
 $env:TEMP=$scratch
 $env:TMP=$scratch
 $processor=Get-Content -LiteralPath (Join-Path $raw 'tb_processor.ps1') -Raw
 $oldCleanup='Remove-Item -Recurse -Force $root -ErrorAction SilentlyContinue'
 $guard=@'
$checked=(Resolve-Path -LiteralPath $root -ErrorAction Stop).Path
$allowed=[IO.Path]::GetFullPath($env:TEMP).TrimEnd([IO.Path]::DirectorySeparatorChar)+[IO.Path]::DirectorySeparatorChar
if(-not $checked.StartsWith($allowed,[StringComparison]::OrdinalIgnoreCase) -or (Split-Path -Leaf $checked) -cnotmatch '^tbxlsx_[a-f0-9]{32}$'){throw 'Unsafe scratch path.'}
Remove-Item -LiteralPath $checked -Recurse -Force -ErrorAction Stop
'@
 if(([regex]::Matches($processor,[regex]::Escape($oldCleanup))).Count -ne 2){throw 'Unknown cleanup semantics in the Adib processor.'}
 $safe=Join-Path $raw 'tb_processor_scoped.ps1'
 [IO.File]::WriteAllText($safe,$processor.Replace($oldCleanup,$guard))
 $pwsh=Join-Path $PSHOME 'pwsh.exe'
 & $pwsh -NoProfile -NonInteractive -File $safe -Year $yy -Period $pp
 if($LASTEXITCODE -ne 0){throw 'Adib processor rejected the fresh SAP inputs.'}
 $outName='TB 2000 {0:00}.{1:00} (Exc Derivatif) AUTO.xlsx' -f [int]$pp,([int]$yy % 100)
 $out=Join-Path (Join-Path $raw 'output') $outName
 & $python $normalize $out $WorkbookPath
 if($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $WorkbookPath -PathType Leaf)){
  throw 'No validated XML-compatible TB workbook to submit.'
 }
}finally{
 foreach($key in $scopeVars.Keys){[Environment]::SetEnvironmentVariable($key,$scopeVars[$key],'Process')}
}
