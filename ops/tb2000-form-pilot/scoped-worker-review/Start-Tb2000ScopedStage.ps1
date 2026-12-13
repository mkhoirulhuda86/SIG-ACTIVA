[CmdletBinding()]
param(
 [uri]$Origin,
 [Parameter(Mandatory)][int]$FiscalYear,
 [Parameter(Mandatory)][int]$FiscalPeriod,
 [Parameter(Mandatory)][string]$AdibRoot,
 [Parameter(Mandatory)][string]$AdibManifestSha256,
 [Parameter(Mandatory)][string]$PythonPath,
 [Parameter(Mandatory)][string]$NodeSha256,
 [string]$TokenFile,[string]$SapProfilePath,[string]$PreviewShareDpapiFile,
 [string]$OfflineRetryPlanPath,[string]$OfflineRetryPlanSha256,
 [switch]$Run,[switch]$AllowScopedCapture,[switch]$Once
)
$ErrorActionPreference='Stop'
$offline=[bool]($OfflineRetryPlanPath -or $OfflineRetryPlanSha256)
if($offline -and ($AllowScopedCapture -or -not $Once -or $OfflineRetryPlanSha256 -cnotmatch '^[a-f0-9]{64}$')){throw 'Offline recovery requires exact plan and -Once, never -AllowScopedCapture.'}
Set-StrictMode -Version Latest
if(-not $IsWindows -or $PSVersionTable.PSVersion.Major -lt 7){throw 'Approved Windows PowerShell 7 required.'}
function OwnedFile([string]$p){
 $f=Get-Item -LiteralPath $p
 if($f.PSIsContainer -or ($f.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $f.Length -eq 0){throw 'Expected a local intact package file'}
 return $f
}
function Sha([string]$loc){(Get-FileHash -LiteralPath (OwnedFile $loc).FullName -Algorithm SHA256).Hash.ToLowerInvariant()}
function PutOnce([string]$p,$obj){
 $json=$obj|ConvertTo-Json -Depth 16 -Compress
 if(Test-Path -LiteralPath $p){
  if([IO.File]::ReadAllText((OwnedFile $p).FullName) -cne $json){throw 'New Preview URL requires fresh bundle folder.'}
 }else{
  $st=[IO.File]::Open($p,[IO.FileMode]::CreateNew)
  try{$bs=[Text.Encoding]::UTF8.GetBytes($json);$st.Write($bs,0,$bs.Length)}finally{$st.Dispose()}
 }
}
$private=(Get-Item -LiteralPath $AdibRoot)
if(-not $private.PSIsContainer -or ($private.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Approved sealed Adib folder required.'}
$sealed=Join-Path $private.FullName 'tb2000-input-hashes.json'
if($AdibManifestSha256 -cnotmatch '^[a-f0-9]{64}$' -or (Sha $sealed) -cne $AdibManifestSha256){throw 'Source runtime approval manifest mismatch.'}
$a=Get-Content -LiteralPath $sealed -Raw|ConvertFrom-Json
foreach($input in @(@('runtime/sap_pull_runtime.vbs',$a.runtimeSha256),@('tb_processor.ps1',$a.processorSha256),@('TB_TEMPLATE_2000.xlsx',$a.templateSha256))){
 if($input[1] -cnotmatch '^[a-f0-9]{64}$' -or (Sha (Join-Path $private.FullName $input[0])) -cne $input[1]){throw 'Adib runtime, processor or clean workbook changed.'}
}
$files=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'files.json') -Raw|ConvertFrom-Json -AsHashtable
foreach($key in $files.Keys){
 if($key -cnotmatch '^[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)*$' -or $key.Split('/') -contains '..' -or
    $files[$key] -cnotmatch '^[a-f0-9]{64}$' -or (Sha (Join-Path $PSScriptRoot $key)) -cne $files[$key]){
    throw 'Candidate manifest integrity verification failed.'
 }
}
$py=(OwnedFile $PythonPath).FullName
if((Split-Path -Leaf $py) -ine 'python.exe'){throw 'Wrong approved Python executable.'}
& $py -B -I -c 'import openpyxl'
if($LASTEXITCODE){throw 'Native openpyxl unavailable.'}
$node=(Get-Command node.exe -CommandType Application -ErrorAction Stop).Source
if($NodeSha256 -cnotmatch '^[a-f0-9]{64}$' -or (Sha $node) -cne $NodeSha256){throw 'Node runtime hash mismatch.'}
$verifier=Join-Path $PSScriptRoot 'Verify-Tb2000ScopedForm.mjs'
$test=& $node $verifier selftest
if($LASTEXITCODE -or $test -cne 'TB2000_SCOPED_FORM_VERIFIER_READY'){throw 'Independent verifier not ready.'}
$adapter=Join-Path $PSScriptRoot 'Tb2000-ScopedStageAdapter.ps1'
if($FiscalYear -lt 2000 -or $FiscalYear -gt 2100 -or $FiscalPeriod -lt 2 -or $FiscalPeriod -gt 12){
 throw 'Month 01 needs a validated prior-fiscal-year opening balance; this native adapter supports months 02�12.'
}
$grant='{0:0000}-{1:00}' -f $FiscalYear,$FiscalPeriod
$stageKey='SIG_ACTIVA_TB2000_STAGE_SCOPE'
$captureKey='SIG_ACTIVA_TB2000_STAGE_CAPTURE_SCOPE'
$prior=@{}
foreach($k in @($stageKey,$captureKey,'SIG_ACTIVA_TB2000_ADIB_ROOT','SIG_ACTIVA_TB2000_PYTHON')){$prior[$k]=[Environment]::GetEnvironmentVariable($k,'Process')}
try{
 [Environment]::SetEnvironmentVariable($stageKey,$grant,'Process')
 if($offline -and (Sha $OfflineRetryPlanPath) -cne $OfflineRetryPlanSha256){throw 'Offline recovery plan pin mismatch.'}
 $phase=& $adapter -Preflight
 if(-not $phase -or $phase.status -cne 'TB2000_SCOPED_LOCAL_PACKAGE_PRECHECK_OK'){throw 'Scoped adapter not ready.'}
 [Environment]::SetEnvironmentVariable($captureKey,$null,'Process')
 $s=@(& $adapter -ListSupportedPeriods)
 if($s.Count -ne 1 -or $s[0].companyCode -cne '2000' -or $s[0].fiscalYear -ne $FiscalYear -or $s[0].fiscalPeriod -ne $FiscalPeriod){throw 'Unexpected capability.'}
 if(-not $Origin){if($Run){throw 'Exact immutable Preview origin required.'};[pscustomobject]@{status='TB2000_SCOPED_V29_OFFLINE_PREFLIGHT_OK';scope=$s[0];catalogCreated=$false};return}
 if($Origin.Scheme -cne 'https' -or $Origin.DnsSafeHost -cnotmatch '^sig-activa-[a-z0-9-]+\.vercel\.app$' -or
  $Origin.AbsolutePath -cne '/' -or -not $Origin.IsDefaultPort -or $Origin.UserInfo -or $Origin.Query -or $Origin.Fragment){throw 'Exact immutable Preview origin required.'}
 $engine=Join-Path $PSScriptRoot 'portable/build-cost-structure-package.mjs'
 $binary=Join-Path $PSScriptRoot 'portable/build-cost-structure-executable.cjs'
 $cat=Join-Path $PSScriptRoot 'catalog.tb2000-scoped-stage.json'
 PutOnce $cat ([ordered]@{protocol=1;handlers=[ordered]@{COST_TB_EXTRACT=[ordered]@{
  stagingOrigin=$Origin.AbsoluteUri;stagingProject='hrphqahroytajufkfkxg';mode='SAP_LIVE';companyCodes=@('2000')
  formScope=[ordered]@{companyCode='2000';fiscalYear=$FiscalYear;fiscalPeriod=$FiscalPeriod}
  adapterPath=$adapter;adapterSha256=(Sha $adapter);engineEntry=$engine;engineSha256=(Sha $engine)
  engineExecutableSha256=(Sha $binary);formEvidenceSha256=(Sha $verifier)
 }}})
 [pscustomobject]@{status='TB2000_SCOPED_V29_STAGE_PREFLIGHT_OK';catalogPath=$cat;catalogSha=(Sha $cat);manifestSha=(Sha (Join-Path $PSScriptRoot 'files.json'));scope=$s[0]}
 if(-not $Run){return}
 if(-not $TokenFile -or -not $SapProfilePath -or -not $PreviewShareDpapiFile){throw 'Reuse paired restricted staging files and exact Preview access.'}
 foreach($path in @($TokenFile,$SapProfilePath,$PreviewShareDpapiFile)){if((OwnedFile $path).FullName -match '\\DesktopAgentProduction\\'){throw 'Production pairing files cannot be used.'}}
 [Environment]::SetEnvironmentVariable('SIG_ACTIVA_TB2000_ADIB_ROOT',$private.FullName,'Process')
 [Environment]::SetEnvironmentVariable('SIG_ACTIVA_TB2000_PYTHON',$py,'Process')
 if($AllowScopedCapture){[Environment]::SetEnvironmentVariable($captureKey,$grant,'Process')}
 & (Join-Path $PSScriptRoot 'Run-DesktopAgent.ps1') -BaseUrl $Origin.AbsoluteUri -CatalogPath $cat -Tb2000AdjustmentStaging -Tb2000StagingCatalogSha256 (Sha $cat) -TokenFile $TokenFile -SapProfilePath $SapProfilePath -PreviewBypassFile $PreviewShareDpapiFile -Once:$Once -Tb2000OfflineRetryPlanPath $OfflineRetryPlanPath -Tb2000OfflineRetryPlanSha256 $OfflineRetryPlanSha256
}finally{foreach($k in $prior.Keys){[Environment]::SetEnvironmentVariable($k,$prior[$k],'Process')}}

