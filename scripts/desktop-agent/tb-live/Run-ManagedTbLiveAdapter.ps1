#Requires -Version 7.2
[CmdletBinding()]
param(
 [Parameter(Mandatory)][string]$RequestPath,
 [Parameter(Mandatory)][string]$WorkbookPath,
 [Parameter(Mandatory)][string]$SapProfilePath,
 [Parameter(Mandatory)][string]$OriginalAdapterPath
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
function Get-TbFile([string]$path,[long]$max=50MB){
 if(-not [IO.Path]::IsPathFullyQualified($path)){throw 'TB_PATH_INVALID'}
 $f=Get-Item -LiteralPath $path -Force
 if($f.PSIsContainer -or ($f.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $f.Length -lt 1 -or $f.Length -gt $max){throw 'TB_FILE_INVALID'}
 $dir=$f.Directory
 while($dir){
  if($dir.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'TB_REPARSE_POINT'}
  $dir=$dir.Parent
 }
 return $f
}
function Get-TbHash($f){(Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash.ToLowerInvariant()}
function Assert-TbHash($f,[string]$pin){
 if($pin -cnotmatch '^[a-f0-9]{64}$' -or (Get-TbHash $f) -cne $pin){throw 'TB_SOURCE_PIN_MISMATCH'}
}
function Test-BoundTbSession([string]$vbs,[bool]$CaptureWindow) {
 $si=[Diagnostics.ProcessStartInfo]::new((Join-Path $env:SystemRoot 'System32\cscript.exe'))
 $si.UseShellExecute=$false;$si.CreateNoWindow=$true
 $si.RedirectStandardOutput=$true;$si.RedirectStandardError=$true
 $si.ArgumentList.Add('//nologo')
 $si.ArgumentList.Add('//T:15')
 $si.ArgumentList.Add($vbs)
 if($CaptureWindow){$si.ArgumentList.Add('--capture-window')}
 $p=[Diagnostics.Process]::Start($si)
 try{
  $so=$p.StandardOutput.ReadToEndAsync();$se=$p.StandardError.ReadToEndAsync()
  if(-not $p.WaitForExit(20000)){try{$p.Kill()}catch{};return $null}
  # Do not print any SAP screen/profile details from the COM host.
  $handle=$so.GetAwaiter().GetResult().Trim();$null=$se.GetAwaiter().GetResult()
  if($p.ExitCode -ne 0){return $null}
  if(-not $CaptureWindow){return 'READY'}
  if($handle -cnotmatch '^(0[xX][0-9a-fA-F]{1,16}|[1-9][0-9]{0,19})$'){return $null}
  $handle
 }finally{$p.Dispose()}
}

$request=Get-TbFile $RequestPath 4096
$profile=Get-TbFile $SapProfilePath 16384
$adapter=Get-TbFile $OriginalAdapterPath 1MB
Assert-TbHash $adapter '23e1ac65fd5434f99945021d0e2accc2e5bef0fc2ed58a09b5c40165025b1ce7'
if([IO.Path]::GetFullPath($WorkbookPath) -ine (Join-Path $request.DirectoryName 'workbook.xlsx') -or (Test-Path -LiteralPath $WorkbookPath)){throw 'TB_EXPECTED_NEW_JOB_WORKBOOK'}
$job=Get-Content -LiteralPath $request.FullName -Raw|ConvertFrom-Json
if($job.companyCode -isnot [string] -or $job.companyCode -cnotin @('2000','7000') -or
   ($job.fiscalYear -isnot [int] -and $job.fiscalYear -isnot [long]) -or $job.fiscalYear -ne 2026 -or
   ($job.fiscalPeriod -isnot [int] -and $job.fiscalPeriod -isnot [long]) -or $job.fiscalPeriod -ne 11){throw 'TB_JOB_UNSUPPORTED'}
# The worker sets the profile and exact session only after reservation.
# Defer only before any extraction/transaction has started.
if($env:SIG_ACTIVA_SAP_SESSION_ID -cnotmatch '^/app/con\[[0-9]+\]/ses\[[0-9]+\]$' -or
   [string]::IsNullOrWhiteSpace($env:SIG_ACTIVA_SAP_PROFILE)){exit 75}
if((Get-TbFile $env:SIG_ACTIVA_SAP_PROFILE 16384).FullName -ine $profile.FullName){exit 75}
$settings=Get-Content -LiteralPath $profile.FullName -Raw|ConvertFrom-Json
if($settings.system -cnotmatch '^[A-Z0-9]{3}$' -or $settings.client -cnotmatch '^\d{3}$' -or
   [string]::IsNullOrWhiteSpace($settings.sapUser)){throw 'TB_PROFILE_INVALID'}
$vars=@('TB_TEST_SID','TB_TEST_CLIENT','TB_TEST_USER','SIG_ACTIVA_TB_SAP_WINDOW_HANDLE','SIG_ACTIVA_TB_SAP_LIVE_MANIFEST',
 'SIG_ACTIVA_TB7000_COLLECTOR_MANIFEST','SIG_ACTIVA_TB7000_COLLECTOR_MANIFEST_SHA256',
 'SIG_ACTIVA_TB7000_MODULE_MANIFEST','SIG_ACTIVA_TB7000_MODULE_MANIFEST_SHA256')
$old=@{}
foreach($k in $vars){$old[$k]=[Environment]::GetEnvironmentVariable($k,'Process')}
try{
 $env:TB_TEST_SID=[string]$settings.system
 $env:TB_TEST_CLIENT=[string]$settings.client
 $env:TB_TEST_USER=[string]$settings.sapUser
 $preflight=Get-TbFile (Join-Path $PSScriptRoot 'Test-TbSessionBinding.vbs') 64KB
 $env:SIG_ACTIVA_TB_SAP_WINDOW_HANDLE=$null
 $captureWindow=$job.companyCode -ceq '7000'
 $windowHandle=Test-BoundTbSession $preflight.FullName $captureWindow
 if(-not $windowHandle){exit 75}
 if($captureWindow){$env:SIG_ACTIVA_TB_SAP_WINDOW_HANDLE=$windowHandle}
 # Verify the original local configuration before deriving a job-local
 # overlay. This still calls the original pinned checks with no SAP actions.
 & $adapter.FullName -CheckConfiguration -PilotCompanyCode $job.companyCode | Out-Null
 if($job.companyCode -ceq '2000'){
  $python=Get-TbFile $env:SIG_ACTIVA_TB2000_PYTHON
  Assert-TbHash $python $env:SIG_ACTIVA_TB2000_PYTHON_SHA256
 }else{
  $collector=Get-TbFile $env:SIG_ACTIVA_TB7000_COLLECTOR_MANIFEST 16384
  Assert-TbHash $collector $env:SIG_ACTIVA_TB7000_COLLECTOR_MANIFEST_SHA256
  $metadata=Get-Content -LiteralPath $collector.FullName -Raw|ConvertFrom-Json
  $python=Get-TbFile $env:SIG_ACTIVA_TB7000_PYTHON
  Assert-TbHash $python $metadata.pythonSha256
 }
 if($python.Name -ine 'python.exe'){throw 'TB_PYTHON_UNVERIFIED'}
 $builder=Get-TbFile (Join-Path $PSScriptRoot 'Prepare-TbSessionOverlay.py') 128KB
 $attempt=Join-Path $request.DirectoryName ('tb-session-attempt-'+[guid]::NewGuid().ToString('N'))
 $null=New-Item -ItemType Directory -Path $attempt -ErrorAction Stop
 $stage=Join-Path $attempt 'tb-session-code'
 & $python.FullName -I -B $builder.FullName $job.companyCode $adapter.FullName $stage
 if($LASTEXITCODE -ne 0){throw 'TB_SESSION_OVERLAY_REJECTED'}
 $receiptFile=Get-TbFile (Join-Path $stage 'source-receipt.json') 16384
 $receipt=Get-Content -LiteralPath $receiptFile.FullName -Raw|ConvertFrom-Json
 $entries=@($receipt.PSObject.Properties)
 if($entries.Count -lt 4 -or $entries.Count -gt 64){throw 'TB_SESSION_OVERLAY_RECEIPT'}
 foreach($entry in $entries){
  if($entry.Name -cnotmatch '^[A-Za-z0-9_-]+\.(?:ps1|vbs|py|json)$'){throw 'TB_SESSION_OVERLAY_ENTRY'}
  Assert-TbHash (Get-TbFile (Join-Path $stage $entry.Name) 2MB) $entry.Value
 }
 if(@(Get-ChildItem -LiteralPath $stage -Force).Count -ne ($entries.Count+1)){throw 'TB_SESSION_OVERLAY_EXTRA'}
 $env:SIG_ACTIVA_TB_SAP_LIVE_MANIFEST=Join-Path $stage 'adapter-manifest.json'
 if($job.companyCode -ceq '7000'){
  $env:SIG_ACTIVA_TB7000_COLLECTOR_MANIFEST=Join-Path $stage 'collector.json'
  $env:SIG_ACTIVA_TB7000_COLLECTOR_MANIFEST_SHA256=Get-TbHash (Get-TbFile $env:SIG_ACTIVA_TB7000_COLLECTOR_MANIFEST 16384)
  $env:SIG_ACTIVA_TB7000_MODULE_MANIFEST=Join-Path $stage 'modules.json'
  $env:SIG_ACTIVA_TB7000_MODULE_MANIFEST_SHA256=Get-TbHash (Get-TbFile $env:SIG_ACTIVA_TB7000_MODULE_MANIFEST 16384)
 }
 if((Test-BoundTbSession $preflight.FullName $captureWindow) -cne $windowHandle){exit 75}
 # Extraction starts here. No subsequent status may be reported as defer.
 $managed=Get-TbFile (Join-Path $stage 'Run-TbSapLiveAdapter.ps1') 1MB
 Assert-TbHash $managed '23e1ac65fd5434f99945021d0e2accc2e5bef0fc2ed58a09b5c40165025b1ce7'
 $local:LASTEXITCODE=0
 & $managed.FullName -RequestPath $request.FullName -WorkbookPath $WorkbookPath -SapProfilePath $profile.FullName
 if($LASTEXITCODE -ne 0){throw 'TB_SESSION_BOUND_EXTRACTION_FAILED'}
}finally{
 foreach($key in $old.Keys){[Environment]::SetEnvironmentVariable($key,$old[$key],'Process')}
}
