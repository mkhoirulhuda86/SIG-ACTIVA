[CmdletBinding()]
param(
 [Parameter(Mandatory=$true)][string]$BaseUrl,
 [Parameter(Mandatory=$true)][string]$CatalogPath,
 [string]$TokenFile,
 [string]$SapProfilePath,
 [string]$PreviewBypassFile,
 [string]$SettlementConfigPath,
 [string]$SettlementWorkRoot,
 [switch]$Tb2000AdjustmentStaging,
 [switch]$Tb7000FormStaging,
 [string]$Tb2000StagingCatalogSha256,
 [string]$Tb7000FullRecoveryPlanPath,
 [string]$Tb7000FullRecoveryPlanSha256,
 [string]$Tb2000OfflineRetryPlanPath,
 [string]$Tb2000OfflineRetryPlanSha256,
 [switch]$SaveToken,
 [switch]$Once
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
$uri=[Uri]$BaseUrl
if($uri.Scheme -ne 'https' -or $uri.UserInfo -or $uri.Query -or $uri.Fragment -or $uri.AbsolutePath -ne '/') { throw 'Use the exact approved HTTPS application origin, without path or query.' }
$endpoint=$uri.GetLeftPart([UriPartial]::Authority)+'/api/desktop-agent'
if($Tb2000AdjustmentStaging -and $Tb7000FormStaging){throw 'Select one staging company.'}
$previewForm=$Tb2000AdjustmentStaging -or $Tb7000FormStaging
$formCompany=if($Tb7000FormStaging){'7000'}else{'2000'}
if($previewForm){
 if($uri.AbsoluteUri -ceq 'https://sigactiva.vercel.app/' -or $uri.DnsSafeHost -cnotmatch '^sig-activa-[a-z0-9-]+\.vercel\.app$' -or
    -not $uri.IsDefaultPort -or $SettlementConfigPath -or $SaveToken -or -not $TokenFile -or -not $SapProfilePath -or
    $Tb2000StagingCatalogSha256 -cnotmatch '^[a-f0-9]{64}$'){throw 'TB 2000 staging needs isolated exact Preview, pinned catalog and paired token.'}
 $catalogItem=Get-Item -LiteralPath $CatalogPath
 if($catalogItem.PSIsContainer -or ($catalogItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
    (Get-FileHash -LiteralPath $catalogItem.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne $Tb2000StagingCatalogSha256){
  throw 'TB 2000 staging catalog verification failed.'
 }
}
$catalog=Get-Content -LiteralPath $CatalogPath -Raw | ConvertFrom-Json
if($catalog.protocol -ne 1){throw 'Unsupported local catalog protocol.'}
$tbEntry=$catalog.handlers.PSObject.Properties['COST_TB_EXTRACT']
$tbCapable=$false
$tbCompactCapable=$false
$tbCompanyCodes=@()
$tbSupportedPeriods=$null
$tb2000FormScope=$null
$tb7000NoGiReady=$false
$tb7000NoGiConfig=$null
$tb7000NoGiDriverSha=$null
$fullCaptureRecovery=$null
function Assert-Tb2000EngineExecutable([string]$entry,[string]$expected) {
 if($expected -cnotmatch '^[a-f0-9]{64}$'){throw 'Missing approved TB 2000 portable executable pin.'}
 $dir=Get-Item -LiteralPath (Split-Path -Parent $entry)
 if(-not $dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Invalid TB 2000 portable engine folder.'}
 $binary=Get-Item -LiteralPath (Join-Path $dir.FullName 'build-cost-structure-executable.cjs')
 if($binary.PSIsContainer -or ($binary.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $binary.Length -lt 1024 -or
    (Get-FileHash -LiteralPath $binary.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne $expected){
  throw 'Approved TB 2000 portable executable hash did not match.'
 }
}
if($null -ne $tbEntry){
 $tbConfig=$tbEntry.Value
 try {
 if($previewForm){
  if($tbConfig.stagingOrigin -cne $uri.AbsoluteUri -or $tbConfig.stagingProject -cne 'hrphqahroytajufkfkxg' -or
     $tbConfig.companyCodes.Count -ne 1 -or $tbConfig.companyCodes[0] -cne $formCompany -or
     $tbConfig.formScope.companyCode -cne $formCompany -or [string]$tbConfig.formScope.fiscalYear -cnotmatch '^(20[0-9]{2}|2100)$' -or
     [string]$tbConfig.formScope.fiscalPeriod -cnotmatch '^([2-9]|1[0-2])$'){throw 'Invalid exact TB 2000 staging scope.'}
  if($Tb7000FormStaging -and ($tbConfig.formScope.fiscalYear -ne 2026 -or $tbConfig.formScope.fiscalPeriod -ne 10)){
   throw 'TB 7000 form pilot supports exact October 2026 only.'
  }
  $tb2000FormScope=@{companyCode=$formCompany;fiscalYear=[int]$tbConfig.formScope.fiscalYear;fiscalPeriod=[int]$tbConfig.formScope.fiscalPeriod}
 } elseif($tbConfig.productionOrigin -cne $uri.AbsoluteUri -or $uri.AbsoluteUri -cne 'https://sigactiva.vercel.app/' -or $PreviewBypassFile -or -not $TokenFile -or -not $SapProfilePath){
  throw 'Cost TB requires its exact production origin, a paired device token and a SAP profile.'
 }
 if($tbConfig.mode -cne 'SAP_LIVE'){throw 'Select a locally configured Cost TB adapter mode.'}
 if(-not [IO.Path]::IsPathFullyQualified([string]$tbConfig.adapterPath) -or [IO.Path]::GetExtension([string]$tbConfig.adapterPath) -ine '.ps1'){
  throw 'Cost TB requires a local PowerShell adapter.'
 }
 $tbCapable=$true
 $compactEntry=$tbConfig.PSObject.Properties['engineEntry']
 if($null -ne $compactEntry){
   $engineEntry=[string]$compactEntry.Value
   if(-not [IO.Path]::IsPathFullyQualified($engineEntry) -or [IO.Path]::GetFileName($engineEntry) -cne 'build-cost-structure-package.mjs' -or -not (Test-Path -LiteralPath $engineEntry -PathType Leaf)){
    throw 'Compact TB requires the approved local Engine 1 entry point.'
   }
   if($previewForm){
    $engineFile=Get-Item -LiteralPath $engineEntry
    if(($engineFile.Attributes -band [IO.FileAttributes]::ReparsePoint) -or [string]$tbConfig.engineSha256 -cnotmatch '^[a-f0-9]{64}$' -or
       (Get-FileHash -LiteralPath $engineEntry -Algorithm SHA256).Hash.ToLowerInvariant() -cne [string]$tbConfig.engineSha256){
     throw 'Approved local TB 2000 package engine hash did not match.'
    }
    Assert-Tb2000EngineExecutable $engineEntry ([string]$tbConfig.engineExecutableSha256)
   }
   $adapterPath=Get-Item -LiteralPath $tbConfig.adapterPath
   if($adapterPath.PSIsContainer -or ($adapterPath.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
       [string]$tbConfig.adapterSha256 -cnotmatch '^[a-f0-9]{64}$' -or
       (Get-FileHash -LiteralPath $adapterPath.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne [string]$tbConfig.adapterSha256){
      throw 'Approved local TB adapter hash did not match.'
   }
   $companyConfig=$tbConfig.PSObject.Properties['companyCodes']
   $enabledCompanies=@('7000')
   if($previewForm){$enabledCompanies=@($formCompany)}
   elseif($null -ne $companyConfig -and $companyConfig.Value -ccontains '2000'){$enabledCompanies+='2000'}
   $adapterParameters=(Get-Command -Name $adapterPath.FullName).Parameters
   if($Tb7000FormStaging){
    if($PSVersionTable.PSEdition -ne 'Core'){throw 'TB 7000 form Preview requires PowerShell 7.'}
    $proofPath=Join-Path $PSScriptRoot 'Verify-Tb7000FormEvidence.mjs'
    if([string]$tbConfig.formEvidenceSha256 -cnotmatch '^[a-f0-9]{64}$' -or
       (Get-FileHash -LiteralPath $proofPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne [string]$tbConfig.formEvidenceSha256){throw 'Missing pinned TB 7000 form verifier.'}
   }
   $noGiEntry=$tbConfig.PSObject.Properties['mb51NativeProof']
   if($Tb7000FormStaging -and $noGiEntry){
    try{
    $ng=$noGiEntry.Value
    $bridge=Join-Path $PSScriptRoot 'Invoke-Tb7000Mb51Collector.ps1'
    if($ng.bridgeSha256 -cnotmatch '^[a-f0-9]{64}$' -or
       (Get-FileHash -LiteralPath $bridge -Algorithm SHA256).Hash.ToLowerInvariant() -cne $ng.bridgeSha256){
     throw 'Unverified MB51 native bridge.'
    }
    $capability=& $bridge -ConfigPath $ng.configPath -ConfigSha256 $ng.configSha256 -CheckConfiguration
    if($capability.driverSha256 -cnotmatch '^[a-f0-9]{64}$' -or $capability.layout -cne 'MB51_EN_MATDOC_ITEM_LAST_V1'){
     throw 'No approved native MB51 integration.'
    }
    $tb7000NoGiConfig=Get-Content -LiteralPath $ng.configPath -Raw|ConvertFrom-Json
    $tb7000NoGiDriverSha=[string]$capability.driverSha256
    $tb7000NoGiReady=$true
    }catch{
     $tb7000NoGiReady=$false;$tb7000NoGiConfig=$null;$tb7000NoGiDriverSha=$null
     Write-Warning 'Optional MB51 production-GI evidence is not enabled; regular TB flow remains unchanged.'
    }
   }
   if($Tb7000FormStaging -and (-not $adapterParameters.ContainsKey('StagePhase') -or -not $adapterParameters.ContainsKey('OriginalJobId'))){throw 'Missing TB 7000 October form adapter.'}
   if($adapterParameters.ContainsKey('ListSupportedPeriods')){
    $tbSupportedPeriods=@(& $adapterPath.FullName -ListSupportedPeriods | Where-Object {$enabledCompanies -ccontains $_.companyCode})
    if($previewForm){$tbSupportedPeriods=@($tbSupportedPeriods | Where-Object {
      $_.fiscalYear -eq $tb2000FormScope.fiscalYear -and $_.fiscalPeriod -eq $tb2000FormScope.fiscalPeriod
    })}
    $tbCompanyCodes=@($tbSupportedPeriods | Select-Object -ExpandProperty companyCode -Unique)
    if($tbSupportedPeriods.Count -eq 0){throw 'No approved TB fiscal periods were found.'}
   }else{
    if($previewForm){throw 'Exact Ready period support is required.'}
    & $adapterPath.FullName -CheckConfiguration -PilotCompanyCode 7000 | Out-Null
    $tbCompanyCodes=@('7000')
    if($enabledCompanies -ccontains '2000'){
     try {& $adapterPath.FullName -CheckConfiguration -PilotCompanyCode 2000 | Out-Null; $tbCompanyCodes+='2000'}
     catch {Write-Warning 'TB 2000 adapter not ready; TB 7000 remains available.'}
    }
   }
   $node=(Get-Command node.exe -CommandType Application -ErrorAction Stop).Source
   $tbCompactCapable=$true
 } else { throw 'Production TB requires the local workbook engine.' }
 } catch {
  $tbCapable=$false
  $tbCompactCapable=$false
  Write-Warning 'TB adapter not ready; existing HPP and Settlement remain available.'
 }
}
if($previewForm -and (-not $tbCapable -or -not $tbCompactCapable)){throw 'TB 2000 staged adapter and engine not ready.'}
if($SaveToken -and -not $TokenFile){throw 'Specify TokenFile when saving a token.'}
if($SaveToken){
 $secure=Read-Host 'Agent token' -AsSecureString
 $secure | ConvertFrom-SecureString | Set-Content -LiteralPath $TokenFile -Encoding ASCII
}elseif($TokenFile){$secure=Get-Content -LiteralPath $TokenFile | ConvertTo-SecureString}
else{$secure=Read-Host 'Agent token' -AsSecureString}
function Reveal([Security.SecureString]$s){
 $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
 try{return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)}
 finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)}
}
$token=Reveal $secure
if($token -cnotmatch '^[a-f0-9]{64}$'){throw 'Invalid token format.'}
$headers=@{Authorization=('Bearer '+$token)}
if($PreviewBypassFile){
 # Optional Vercel protection bypass, provided by authorized deployment owner.
 # Local DPAPI-encrypted SecureString file, never Git or command line secret.
 $bypass=Reveal (Get-Content -LiteralPath $PreviewBypassFile | ConvertTo-SecureString)
 $headers['x-vercel-protection-bypass']=$bypass
}
$previewSession=$null
if($previewForm -and $PreviewBypassFile){
 # A per-deployment shareable link must be exchanged with the same Preview.
 # It is not an automation bypass header and it is never sent to Production.
 $previewSession=[Microsoft.PowerShell.Commands.WebRequestSession]::new()
 $loginUri=$uri.GetLeftPart([UriPartial]::Authority)+'/login?_vercel_share='+[uri]::EscapeDataString($bypass)
 try{$null=Invoke-WebRequest -Uri $loginUri -WebSession $previewSession -MaximumRedirection 0 -TimeoutSec 15 -ErrorAction Stop}
 catch{if([int]$_.Exception.Response.StatusCode -notin @(301,302,303,307,308)){throw 'Could not initialize approved Preview session.'}}
 $headers.Remove('x-vercel-protection-bypass')
}
function Invoke-Tb7000FormEvidence([string]$root,[string]$request,[string]$id,[string]$snapshot,[string]$recomputed){
 $helper=Join-Path $PSScriptRoot 'Verify-Tb7000FormEvidence.mjs'
 $null=Assert-Tb2000OwnerFile $helper
 if([string]$tbConfig.formEvidenceSha256 -cnotmatch '^[a-f0-9]{64}$' -or
    (Get-FileHash -LiteralPath $helper -Algorithm SHA256).Hash.ToLowerInvariant() -cne [string]$tbConfig.formEvidenceSha256){
  throw 'Unverified TB 7000 form evidence helper.'
 }
 $argsList=@($helper,$root,$request,$id)
 if($snapshot){$argsList+=@($snapshot)}
 if($recomputed){if(-not $snapshot){throw 'INVALID_OUTPUT'};$argsList+=@($recomputed)}
 $proof=& $node @argsList
 if($LASTEXITCODE -ne 0){throw 'INVALID_OUTPUT'}
 $proof | ConvertFrom-Json
}
$retry26=$null
if($env:SIG_ACTIVA_TB7000_V26_FORM_RETRY -ceq '1'){
 $retryPlanFile=Join-Path $PSScriptRoot 'form-retry-plan.local.json'
 if(-not $Tb7000FormStaging -or -not $tb7000NoGiReady -or $null -ne $fullCaptureRecovery -or
    (Get-FileHash -LiteralPath $retryPlanFile -Algorithm SHA256).Hash.ToLowerInvariant() -cne '__DISABLED_LEGACY_V26_PRIVATE_PLAN_SHA__'){
  throw 'TB7000_FORM_RETRY_CONFIG'
 }
 $retry26=Get-Content -LiteralPath $retryPlanFile -Raw|ConvertFrom-Json
}
$retry2000=$null
$offline2000=[bool]($Tb2000OfflineRetryPlanPath -or $Tb2000OfflineRetryPlanSha256)
if($offline2000 -and (-not $Tb2000AdjustmentStaging -or -not $Once -or $retry26 -or $Tb7000FullRecoveryPlanPath -or
 $env:SIG_ACTIVA_TB2000_STAGE_CAPTURE_SCOPE -or $Tb2000OfflineRetryPlanSha256 -cnotmatch '^[a-f0-9]{64}$')){throw 'TB2000_OFFLINE_RETRY_CONFIG'}
$grant=$env:SIG_ACTIVA_TB2000_STAGE_SCOPE
if(-not $Tb2000AdjustmentStaging -or $grant -cnotmatch '^(20[0-9]{2}|2100)-(0[2-9]|1[0-2])$' -or
   $grant -cne ('{0:0000}-{1:00}' -f [int]$tb2000FormScope.fiscalYear,[int]$tb2000FormScope.fiscalPeriod)){
   throw 'Scoped stage grant must exactly match hash-pinned catalog.'
}
function Invoke-Tb2000ScopedProof([string]$phase,[string]$root,[string]$id,[string]$form=''){
 $helper=Join-Path $PSScriptRoot 'Verify-Tb2000ScopedForm.mjs'
 $expected=$tbConfig.formEvidenceSha256
 if($expected -cnotmatch '^[a-f0-9]{64}$' -or (Get-FileHash -LiteralPath $helper).Hash.ToLowerInvariant() -cne $expected){
   throw 'TB2000_SCOPED_PROOF_PIN'
 }
 $null=Assert-Tb2000OwnerFile $root
 $outArgs=@($helper,$phase,$root,$id,$grant.Substring(0,4),$grant.Substring(5,2))
 if($form){$outArgs+=@($form)}
 $got=& $node @outArgs
 if($LASTEXITCODE -ne 0){throw 'TB2000_SCOPED_LOCAL_PROOF_REJECTED'}
 return ($got|ConvertFrom-Json)
}
function Send-Request($payload){
 if($offline2000){
  if($payload.action -ceq 'poll'){
   if($payload.Count -ne 2 -or $payload.tb2000ResumeOnly -isnot [bool] -or -not $payload.tb2000ResumeOnly){
    throw 'TB2000_OFFLINE_RETRY_UNSCOPED_POLL'
   }
  }elseif($payload.action -cnotin @('prepareWorkbook','complete','fail') -or $payload.kind -cne 'COST_TB_EXTRACT' -or
          $payload.jobId -cne $retry2000.jobId -or -not $payload.lease){
   throw 'TB2000_OFFLINE_RETRY_FORBIDDEN_REQUEST'
  }
 }
 $payload.protocol=1
 if($null -ne $retry26){$payload.tb7000FormRetryCapable=$true}
 if($offline2000){$payload.tb2000FormRetryCapable=$true}
 if($null -ne $fullCaptureRecovery){
  $payload.tbCaptureRecoveryCapable=$true
  $payload.tbFullCaptureRecoveryCapable=$true
 }
 $payload.tbCompactCapable=$tbCompactCapable
 $payload.tbArchiveCapable=$tbCompactCapable
 $payload.tbRevisionCapable=($tbCompactCapable -and -not $previewForm)
 if($previewForm -and $tbCompactCapable){
  $payload.tbFormResumeCapable=$true
  if($Tb2000AdjustmentStaging){$payload.tb2000AdjustOnlyResumeCapable=$true}
  $payload.tbFormResumeSupportedPeriods=@($tb2000FormScope)
 }
 if($tbCapable -and $Tb7000FormStaging -and $tb7000NoGiReady){
  $payload.tb7000NoProductionGiCapable=$true
  $payload.dmoCollectorSha256=$tb7000NoGiDriverSha
 }
 if($tbCapable){
  $payload.tbCapable=$true;$payload.tbCompanyCode=$tbCompanyCodes[0];$payload.tbCompanyCodes=@($tbCompanyCodes)
  if($null -ne $tbSupportedPeriods){$payload.tbSupportedPeriods=@($tbSupportedPeriods)}
 }
 $json=ConvertTo-Json -InputObject $payload -Depth 15 -Compress
 $opt=@{Method='Post';Uri=$endpoint;Headers=$headers;ContentType='application/json; charset=utf-8';Body=[Text.Encoding]::UTF8.GetBytes($json);TimeoutSec=15;MaximumRedirection=0}
 if($null -ne $previewSession){$opt.WebSession=$previewSession}
 try{Invoke-RestMethod @opt}
 catch{if($previewForm){$status=0;if($_.Exception.Response){$status=[int]$_.Exception.Response.StatusCode};Write-Warning ('Preview worker HTTP '+$status)};throw}
}
function Send-Result($payload){
 for($i=0;$i -lt 3;$i++){
  try{return Send-Request $payload}
  catch{if($i -eq 2){throw};Start-Sleep -Seconds (2+3*$i)}
 }
}

$workRoot=if($previewForm){Join-Path $env:LOCALAPPDATA ('SIGActiva\Tb'+$formCompany+'AdjustmentPreview')}else{Join-Path $env:LOCALAPPDATA 'SIGActiva\DesktopAgent'}
function Assert-Tb2000OwnerFile([string]$path){
 # Reject reparse points on the artifact and every parent below the user's profile root.
 $file=Get-Item -LiteralPath $path
 $expected=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
 $original=$file
 $boundary=(Get-Item -LiteralPath $env:LOCALAPPDATA).FullName
 while($file.FullName -ine $boundary){
  if(-not $file.FullName.StartsWith($boundary.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase) -or
     ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
     (Get-Acl -LiteralPath $file.FullName).GetOwner([Security.Principal.SecurityIdentifier]).Value -cne $expected){
   throw 'INVALID_OUTPUT'
  }
  $file=Get-Item -LiteralPath ([IO.Path]::GetDirectoryName($file.FullName))
 }
 if($file.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'INVALID_OUTPUT'}
 return $original
}
$null=New-Item -Path $workRoot -ItemType Directory -Force
if($previewForm){$null=Assert-Tb2000OwnerFile $workRoot}
$statusPath=Join-Path $workRoot 'status.json'
if($offline2000){
 $pf=Assert-Tb2000OwnerFile $Tb2000OfflineRetryPlanPath
 if($pf.PSIsContainer -or $pf.Length -lt 50 -or $pf.Length -gt 4096 -or
   (Get-FileHash -LiteralPath $pf.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne $Tb2000OfflineRetryPlanSha256){throw 'TB2000_OFFLINE_RETRY_PLAN_PIN'}
 $retry2000=Get-Content -LiteralPath $pf.FullName -Raw|ConvertFrom-Json
 if(@($retry2000.PSObject.Properties).Count -ne 7 -or $retry2000.protocol -ne 1 -or $retry2000.scope -cne $grant -or
   [string]$retry2000.jobId -cnotmatch '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$' -or
   $retry2000.beforeMappingSha256 -ceq $retry2000.mappingSha256){throw 'TB2000_OFFLINE_RETRY_PLAN_SCOPE'}
 foreach($digest in @($retry2000.sourceSha256,$retry2000.inputsSha256,$retry2000.beforeMappingSha256,$retry2000.mappingSha256)){
  if($digest -cnotmatch '^[a-f0-9]{64}$'){throw 'TB2000_OFFLINE_RETRY_PLAN_VALUES'}
 }
 $statusPath=Join-Path $workRoot ('offline-retry-'+$retry2000.jobId+'.status.json')
 $existing=Join-Path $workRoot $retry2000.jobId
 $null=Assert-Tb2000OwnerFile $existing
 foreach($name in @('compact-master-repair-1.json','result.json','cost-package.json','cost-package.sha256','cost-evidence.json.gz','cost-revision.xlsx')){
  if(Test-Path -LiteralPath (Join-Path $existing $name)){throw 'TB2000_OFFLINE_RETRY_PREVIOUS_OUTPUT'}
 }
 $null=Assert-Tb2000OwnerFile (Join-Path $existing 'compact-master.json')
 $preverify=Invoke-Tb2000ScopedProof 'resume' $existing $retry2000.jobId (Join-Path $existing 'form-resume-scoped.json')
 if($preverify.sourceSha256 -cne $retry2000.sourceSha256 -or $preverify.inputsSha256 -cne $retry2000.inputsSha256){throw 'TB2000_OFFLINE_RETRY_ORIGINAL_PIN'}
}

function Read-Tb7000FullRecoveryPlan([switch]$RequireMissingMb51) {
 if(-not $Tb7000FormStaging -or -not $tb7000NoGiReady -or
    -not $Tb7000FullRecoveryPlanPath -or $Tb7000FullRecoveryPlanSha256 -cnotmatch '^[a-f0-9]{64}$'){throw 'FULL_NATIVE_RECOVERY_CONFIG'}
 $file=Assert-Tb2000OwnerFile $Tb7000FullRecoveryPlanPath
 if($file.Name -cne 'tb7000-full-native-recovery-plan.json' -or $file.PSIsContainer -or
    $file.Length -lt 128 -or $file.Length -gt 8192 -or
    (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne $Tb7000FullRecoveryPlanSha256){throw 'FULL_NATIVE_RECOVERY_PLAN_SHA'}
 $p=Get-Content -LiteralPath $file.FullName -Raw|ConvertFrom-Json
 if(@($p.PSObject.Properties).Count -ne 8 -or $p.protocol -ne 1 -or
    [string]$p.jobId -cnotmatch '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$' -or
    @($p.scope.PSObject.Properties).Count -ne 3 -or $p.scope.companyCode -cne '7000' -or
    $p.scope.fiscalYear -ne 2026 -or $p.scope.fiscalPeriod -ne 10 -or
    [string]$p.captureNonce -cnotmatch '^[a-f0-9]{32}$'){throw 'FULL_NATIVE_RECOVERY_PLAN_SCOPE'}
 foreach($v in @($p.requestSha256,$p.nativeCheckpointSha256,$p.nativeManifestSha256,$p.sourceSha256)){
  if($v -isnot [string] -or $v -cnotmatch '^[a-f0-9]{64}$'){throw 'FULL_NATIVE_RECOVERY_PLAN_DIGEST'}
 }
 $root=Join-Path $workRoot $p.jobId
 $request=Assert-Tb2000OwnerFile (Join-Path $root 'request.json')
 $cpFile=Assert-Tb2000OwnerFile (Join-Path $root 'tb7000-native\\verified-sap-capture.json')
 if((Get-FileHash -LiteralPath $request.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne $p.requestSha256 -or
    (Get-FileHash -LiteralPath $cpFile.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne $p.nativeCheckpointSha256){throw 'FULL_NATIVE_RECOVERY_ORIGINAL_SHA'}
 $cp=Get-Content -LiteralPath $cpFile.FullName -Raw|ConvertFrom-Json
 if($cp.nonce -cne $p.captureNonce -or $cp.manifestSha256 -cne $p.nativeManifestSha256 -or
    $cp.reports.KOB1_COAL_GI.sha256 -cne $p.sourceSha256 -or
    $cp.reports.KOB1_COAL_GI.mediumProductionGiEvidenceRequired -isnot [bool] -or
    -not $cp.reports.KOB1_COAL_GI.mediumProductionGiEvidenceRequired){throw 'FULL_NATIVE_RECOVERY_CHECKPOINT_SCOPE'}
 $proof=Invoke-Tb7000FormEvidence $root $request.FullName $p.jobId
 if($proof.sourceSha256 -cne $p.sourceSha256){throw 'FULL_NATIVE_RECOVERY_REPORT_SHA'}
 foreach($name in @('workbook.xlsx','form-resume.json','tb7000-native\\mb51-native-receipt.json',
   'tb7000-native\\mb51-native-driver-observation.json','tb7000-native\\MB51.native.tsv')){
  if($RequireMissingMb51 -and (Test-Path -LiteralPath (Join-Path $root $name))){throw 'FULL_NATIVE_RECOVERY_ARTIFACT_EXISTS'}
 }
 return $p
}
if($Tb7000FullRecoveryPlanPath -or $Tb7000FullRecoveryPlanSha256){
 $fullCaptureRecovery=Read-Tb7000FullRecoveryPlan
 Write-Host 'TB7000_RECOVERY_CHECKPOINT_REVALIDATED'
}
$mutexName=if($offline2000){'Local\SIGActiva-Tb2000-Offline-Retry-'+$retry2000.jobId}else{'Local\SIGActiva-DesktopAgent-Worker'}
$mutex=[Threading.Mutex]::new($false,$mutexName)
$owns=$false
$lastContact=$null
$profile=$null
$hpp=$catalog.handlers.PSObject.Properties['HPP_EXTRACT']
# Optional local opt-in; the existing desktop tray still launches the same worker.
if(-not $SettlementConfigPath -and $uri.AbsoluteUri -ceq 'https://sigactiva.vercel.app/' -and $TokenFile){
 $installedConfig=Join-Path $PSScriptRoot 'settlement.production.json'
 if(Test-Path -LiteralPath $installedConfig -PathType Leaf){
  $SettlementConfigPath=$installedConfig
  $SettlementWorkRoot=Join-Path $env:LOCALAPPDATA 'SIGActiva\SettlementProductionJobs'
  $null=New-Item -Path $SettlementWorkRoot -ItemType Directory -Force
 }
}
$settlementOn=$null -ne $SettlementConfigPath -and $SettlementConfigPath -ne ''
$settlementQueued=$false
if($settlementOn -and (-not $TokenFile -or $uri.AbsoluteUri -cne 'https://sigactiva.vercel.app/' -or
 -not [IO.Path]::IsPathFullyQualified($SettlementConfigPath) -or -not [IO.Path]::IsPathFullyQualified($SettlementWorkRoot))){
 throw 'Settlement requires the approved production origin, stored token, and local configuration.'
}
$requiresSap=$tbCapable -or $settlementOn -or ($null -ne $hpp -and $hpp.Value.mode -eq 'LocalAdapter')
if($requiresSap -and -not $SapProfilePath){throw 'Provide -SapProfilePath for SAP extraction.'}
function Read-LocalSapProfile {
 if(-not (Test-Path -LiteralPath $SapProfilePath -PathType Leaf)){return $null}
 $candidate=Get-Content -LiteralPath $SapProfilePath -Raw|ConvertFrom-Json
 foreach($key in @('connection','system','client','sapUser','openOnDemand')){
  if($null -eq $candidate.PSObject.Properties[$key]){throw 'Incomplete local SAP profile.'}
 }
 if($candidate.openOnDemand -isnot [bool]){throw 'Invalid local SAP profile.'}
 return $candidate
}
function Write-Status([string]$state,[bool]$sapLoginNeeded=$false){
 $status=@{state=$state;updatedUtc=[DateTime]::UtcNow.ToString('o');lastContactUtc=$script:lastContact;sapLoginNeeded=$sapLoginNeeded}
 $swap=$statusPath+'.tmp'
 [IO.File]::WriteAllText($swap,(ConvertTo-Json $status -Compress))
 for($try=0;$try -lt 4;$try++){
  try{
   if([IO.File]::Exists($statusPath)){[IO.File]::Replace($swap,$statusPath,$statusPath+'.bak');[IO.File]::Delete($statusPath+'.bak')}else{[IO.File]::Move($swap,$statusPath)}
   return
  }catch [IO.IOException]{Start-Sleep -Milliseconds 30}
 }
}
function Heartbeat([string]$state){
 if($offline2000){throw 'TB2000_OFFLINE_RETRY_HEARTBEAT_FORBIDDEN'}
 $reply=Send-Request @{action='heartbeat';state=$state}
 if($reply.ok -ne $true){throw 'HEARTBEAT_REJECTED'}
 $script:lastContact=[DateTime]::UtcNow.ToString('o')
 $queued=$reply.PSObject.Properties['hasQueued']
 $script:settlementQueued=$false
 if($settlementOn -and $state -ne 'RUNNING'){
  $next=$reply.PSObject.Properties['nextKind']
  $script:settlementQueued=$null -ne $next -and $next.Value -ceq 'SETTLEMENT_ACTUAL'
 }
 $needsLogin=$state -eq 'WAITING_LOGIN' -and $null -ne $script:profile -and ($script:settlementQueued -or ($queued -and $queued.Value -is [bool] -and $queued.Value))
 Write-Status $state -sapLoginNeeded $needsLogin
 return $reply
}
function Get-SapReadiness([switch]$Open){
 if($offline2000){throw 'TB2000_OFFLINE_RETRY_SAP_FORBIDDEN'}
 if(-not $requiresSap){return 'READY'}
 try{$script:profile=Read-LocalSapProfile}catch{return 'SAP_BLOCKED'}
 if($null -eq $profile){return 'WAITING_LOGIN'}
 try{
  $status=& (Join-Path $PSScriptRoot 'Ensure-SapSession.ps1') -Connection $profile.connection -System $profile.system -Client $profile.client -SapUser $profile.sapUser -Open:$Open -TimeoutSeconds 8
  if($status -eq 'SAP_READY'){return 'READY'}
 }catch{
  if($_.Exception.Message -in @('SAP_NO_SESSION','SAP_LOGIN_REQUIRED','SAP_LOGON_UNAVAILABLE')){return 'WAITING_LOGIN'}
 }
 return 'SAP_BLOCKED'
}
try{
 try{$owns=$mutex.WaitOne(0)}catch [Threading.AbandonedMutexException]{$owns=$true}
 if(-not $owns){throw 'SIG Activa Desktop Agent is already running in this Windows session.'}
 Write-Status 'STARTING'
 $opened=$false
 Write-Host 'SIG Activa Desktop Agent. Press Ctrl+C to stop.'
 do{
  if(Test-Path -LiteralPath (Join-Path $PSScriptRoot 'pause-agent.flag')){break}
  $job=$null
  try{
   if($offline2000){
    Write-Host 'TB2000_OFFLINE_RETRY_POLL_ONLY'
    $poll=Send-Request @{action='poll';tb2000ResumeOnly=$true}
    $job=$poll.job
   }elseif($null -ne $retry26){
    $poll=Send-Request @{action='poll';tb7000FormRetryOnly=$true}
    $job=$poll.job
   }else{
   $state=Get-SapReadiness
   $ping=Heartbeat $state
   if(Test-Path -LiteralPath (Join-Path $PSScriptRoot 'pause-agent.flag')){break}
   if($state -eq 'READY'){
    $opened=$false
    if($script:settlementQueued){
     Write-Status 'RUNNING'
     # Same worker thread and named mutex: cannot run concurrently with HPP.
     try {& (Join-Path $PSScriptRoot 'Run-SettlementActual.ps1') -BaseUrl $uri -TokenFile $TokenFile -Config $SettlementConfigPath -WorkRoot $SettlementWorkRoot}
     finally {$null=Heartbeat (Get-SapReadiness)}
    }else{
     $poll=Send-Request @{action='poll'}
     $job=$poll.job
    }
   }elseif($Tb2000AdjustmentStaging -and $ping.PSObject.Properties['hasTb2000OfflineResume'] -and $ping.hasTb2000OfflineResume -eq $true){
    $poll=Send-Request @{action='poll';tb2000ResumeOnly=$true}
    $job=$poll.job
   }elseif($tbCompactCapable -and $null -ne $ping.PSObject.Properties['hasRevision'] -and $ping.hasRevision -eq $true){
    $poll=Send-Request @{action='poll';revisionOnly=$true}
    $job=$poll.job
   }elseif($state -eq 'WAITING_LOGIN' -and ($ping.hasQueued -eq $true -or $script:settlementQueued) -and $requiresSap -and $null -ne $profile -and $profile.openOnDemand -and -not $opened){
    $opened=$true
    $state=Get-SapReadiness -Open
    $null=Heartbeat $state
   }
   }
   if($null -ne $job){
    if($previewForm -and ($job.kind -cne 'COST_TB_EXTRACT' -or
       [string]$job.id -cnotmatch '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$')){throw 'INVALID_OUTPUT'}
    if([string]$job.id -notmatch '^[a-f0-9-]{36}$'){throw 'Invalid job ID'}
    if($null -ne $fullCaptureRecovery -and ([string]$job.id -cne [string]$fullCaptureRecovery.jobId -or
       $job.parameters.phase -cnotin @('SAP_CAPTURE_RECOVERY','FORM_RESUME'))){throw 'FULL_NATIVE_RECOVERY_WRONG_CLAIM'}
    if($offline2000 -and ($job.id -cne $retry2000.jobId -or $job.parameters.phase -cne 'FORM_RESUME' -or -not $job.parameters.PSObject.Properties['formRetry'])){
     throw 'TB2000_OFFLINE_RETRY_WRONG_CLAIM'
    }
    $jobDir=Join-Path $workRoot ([string]$job.id)
    if(-not $offline2000){$null=New-Item -Path $jobDir -ItemType Directory -Force}
    if($previewForm){$null=Assert-Tb2000OwnerFile $jobDir}
    $requestPath=Join-Path $jobDir 'request.json'
    $resultPath=Join-Path $jobDir 'result.json'
    $result=$null
    if(-not $offline2000 -and $null -eq $retry26){$null=Heartbeat 'RUNNING'}else{Write-Status 'RUNNING'}
    try{
     $entry=$catalog.handlers.PSObject.Properties[[string]$job.kind]
     if($job.kind -ceq 'COST_TB_EXTRACT'){
      if(-not $tbCapable){throw 'INVALID_OUTPUT'}
      $tb=$job.parameters
      if($null -ne $retry26 -and ($job.id -cne $retry26.jobId -or
          $null -eq $tb.PSObject.Properties['phase'] -or $tb.phase -cne 'FORM_RESUME')){
        throw 'TB7000_FORM_RETRY_WRONG_PHASE'
      }
      if($null -eq $retry26 -and $null -ne $tb.PSObject.Properties['form7000Retry']){
        throw 'TB7000_FORM_RETRY_NOT_CONFIGURED'
      }
      $plan=$tb.PSObject.Properties['compactPlan']
      $revision=if($null -ne $plan){$plan.Value.PSObject.Properties['workbookRevision']}else{$null}
      $phase=$tb.PSObject.Properties['phase']
      $stagePhase=if($phase){[string]$phase.Value}else{''}
      $recovery=$stagePhase -ceq 'SAP_CAPTURE_RECOVERY'
      if($recovery){
       if($null -eq $fullCaptureRecovery -or $job.id -cne $fullCaptureRecovery.jobId -or $tb.recoveryCheckpointKind -cne 'FULL_NATIVE' -or
          $tb.recoveryPlanSha256 -cne $Tb7000FullRecoveryPlanSha256 -or
          $tb.recoveryNativeCheckpointSha256 -cne $fullCaptureRecovery.nativeCheckpointSha256){throw 'FULL_NATIVE_RECOVERY_CLAIM_MISMATCH'}
       $null=Read-Tb7000FullRecoveryPlan -RequireMissingMb51
       Write-Host 'TB7000_RECOVERY_LEASE_CHECKED'
      }
      if($previewForm){
       if($tb.companyCode -cne $formCompany -or $null -eq $plan -or $revision -or $plan.Value.needsForm -ne $true -or
          $tb.archiveRequired -isnot [bool] -or -not $tb.archiveRequired -or
          ($stagePhase -cnotin @('SAP_CAPTURE','FORM_RESUME') -and -not $recovery)){throw 'INVALID_OUTPUT'}
      }elseif($stagePhase){throw 'INVALID_OUTPUT'}
      if($null -eq $revision -and $stagePhase -cne 'FORM_RESUME'){
       $state=Get-SapReadiness
       if($state -ne 'READY'){throw 'SAP_DEFER'}
      }
      if($tb.companyCode -isnot [string] -or $tbCompanyCodes -cnotcontains $tb.companyCode -or
         ($tb.fiscalYear -isnot [int] -and $tb.fiscalYear -isnot [long]) -or
         ($tb.fiscalPeriod -isnot [int] -and $tb.fiscalPeriod -isnot [long])){throw 'INVALID_OUTPUT'}
      if($null -eq $tbSupportedPeriods){
       if($tb.fiscalYear -ne 2026 -or $tb.fiscalPeriod -ne 11){throw 'INVALID_OUTPUT'}
      }elseif(@($tbSupportedPeriods | Where-Object {$_.companyCode -ceq $tb.companyCode -and
       $_.fiscalYear -eq $tb.fiscalYear -and $_.fiscalPeriod -eq $tb.fiscalPeriod}).Count -ne 1){throw 'INVALID_OUTPUT'}
      $tbScope=@{companyCode=[string]$tb.companyCode;fiscalYear=[int]$tb.fiscalYear;fiscalPeriod=[int]$tb.fiscalPeriod}
      $out=Join-Path $jobDir 'workbook.xlsx'
      $stageProof=$null
      $sepSnapshot=$null
      $verifiedNoGi=$null
      $recomputedNoGi=$null
      $retryEntry=$tb.PSObject.Properties['formRetry']
      $formRetry=if($retryEntry){$retryEntry.Value}else{$null}
      if([bool]$retryEntry -ne $offline2000 -or ($offline2000 -and -not $formRetry)){throw 'INVALID_OUTPUT'}
      if($offline2000){
       foreach($key in @('sourceSha256','inputsSha256','beforeMappingSha256','mappingSha256')){
        if($formRetry.$key -cne $retry2000.$key){throw 'INVALID_OUTPUT'}
       }
      }
      if($stagePhase -ceq 'FORM_RESUME'){
       $resume=$plan.Value.formResume
       $stageProof=[string]$resume.inputsSha256
       if($Tb7000FormStaging){
        if($null -ne $retry26){
         $rf=$tb.PSObject.Properties['form7000Retry']
         if($null -eq $rf -or $null -eq $rf.Value -or @($rf.Value.PSObject.Properties).Count -ne 3 -or
            $rf.Value.attempt -ne 1 -or ($rf.Value.attempt -isnot [int] -and $rf.Value.attempt -isnot [long]) -or
            $job.id -cne $retry26.jobId -or $resume.jobId -cne $retry26.jobId -or
            $rf.Value.sourceSha256 -cne $retry26.sourceSha256 -or $resume.sourceSha256 -cne $retry26.sourceSha256 -or
            $rf.Value.inputsSha256 -cne $retry26.inputsSha256 -or $stageProof -cne $retry26.inputsSha256){
          throw 'TB7000_FORM_RETRY_CLAIM_BINDING'
         }
         $copyHelper=Join-Path $PSScriptRoot 'Copy-Tb7000FormRetryInputs.py'
         if((Get-FileHash -LiteralPath $copyHelper -Algorithm SHA256).Hash.ToLowerInvariant() -cne 'a5decbbdfa2b677b6309d1dc3b27310a644631ca61e4d51c722f2c3e5bf936d0'){
          throw 'TB7000_FORM_RETRY_HELPER_PIN'
         }
         $orig=$jobDir
         $retryRoot=Join-Path $PSScriptRoot ('attempt-1-'+[guid]::NewGuid().ToString('N'))
         $null=New-Item -ItemType Directory -Path $retryRoot
         $jobDir=Join-Path $retryRoot ([string]$job.id)
         $claimFile=Join-Path $retryRoot 'form-claim.json'
         [IO.File]::WriteAllText($claimFile,($resume | ConvertTo-Json -Depth 30 -Compress))
         & $tb7000NoGiConfig.pythonPath -B -I $copyHelper $retryPlanFile '__DISABLED_LEGACY_V26_PRIVATE_PLAN_SHA__' $orig $jobDir $claimFile
         if($LASTEXITCODE -ne 0){throw 'TB7000_FORM_RETRY_COPY_FAILED'}
         $out=Join-Path $jobDir 'workbook.xlsx'
         $requestPath=Join-Path $jobDir 'request.json'
         $resultPath=Join-Path $jobDir 'result.json'
         Write-Host 'TB7000_FORM_RETRY_ORIGINALS_VERIFIED'
        }
        $null=Assert-Tb2000OwnerFile $requestPath
        if(Test-Path -LiteralPath $out){throw 'INVALID_OUTPUT'}
        $snapshot=Join-Path $jobDir 'form-resume.json'
        $sb=[Text.Encoding]::UTF8.GetBytes(($resume | ConvertTo-Json -Depth 30 -Compress))
        $sf=[IO.File]::Open($snapshot,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
        try{$sf.Write($sb,0,$sb.Length)}finally{$sf.Dispose()}
        $noGiResume=$resume.PSObject.Properties['dmoNoProductionGi']
        if($noGiResume){
         if(-not $tb7000NoGiReady -or $noGiResume.Value.collectorSha256 -cne $tb7000NoGiDriverSha){throw 'INVALID_OUTPUT'}
         $ng=$tb7000NoGiConfig
         foreach($pinned in @(@{path=$ng.pythonPath;sha=$ng.pythonSha256},@{path=$ng.validatorPath;sha=$ng.validatorSha256},@{path=$ng.formRendererPath;sha=$ng.formRendererSha256})){
          if($pinned.sha -cnotmatch '^[a-f0-9]{64}$' -or
             (Get-FileHash -LiteralPath $pinned.path -Algorithm SHA256).Hash.ToLowerInvariant() -cne $pinned.sha){throw 'INVALID_OUTPUT'}
         }
         & $ng.pythonPath -I $ng.validatorPath 'recompute' $jobDir ([string]$job.id) '2026' '10' $ng.driverPath $ng.driverSha256 $ng.m1ValidatorPath $ng.m1ValidatorSha256
         if($LASTEXITCODE -ne 0){throw 'INVALID_OUTPUT'}
         $recomputedNoGi=Join-Path $jobDir 'dmo-no-production-gi-recomputed.json'
        }
        $verified=Invoke-Tb7000FormEvidence $jobDir $requestPath ([string]$job.id) $snapshot $recomputedNoGi
        if($recomputedNoGi){
         if($verified.dmoNoProductionGiVerifiedSha256 -cne $stageProof){throw 'INVALID_OUTPUT'}
         $verifiedNoGi=$verified
         $receiptFile=Join-Path $jobDir 'dmo-no-production-gi-verifier-receipt.json'
         $target=[IO.File]::Open($receiptFile,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
         try{$rv=[Text.Encoding]::UTF8.GetBytes(($verified|ConvertTo-Json -Compress));$target.Write($rv,0,$rv.Length)}finally{$target.Dispose()}
        }
        if($verified.sourceSha256 -cne $resume.sourceSha256 -or $verified.inputsSha256 -cne $stageProof){throw 'INVALID_OUTPUT'}
       }else{
       $sepSnapshot=Join-Path $jobDir 'form-resume-scoped.json'
       if($offline2000){
        $null=Assert-Tb2000OwnerFile $sepSnapshot
        $helper=Join-Path $PSScriptRoot 'Verify-Tb2000ScopedForm.mjs'
        if((Get-FileHash -LiteralPath $helper -Algorithm SHA256).Hash.ToLowerInvariant() -cne $tbConfig.formEvidenceSha256){throw 'INVALID_OUTPUT'}
        $verdict=($resume|ConvertTo-Json -Depth 30 -Compress) | & $node $helper 'compare-form' $sepSnapshot
        if($LASTEXITCODE -ne 0 -or $verdict -cne 'TB2000_OFFLINE_RETRY_CANONICAL_FORM_OK'){throw 'INVALID_OUTPUT'}
       }else{
        $sf=[IO.File]::Open($sepSnapshot,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
        try{$bytes=[Text.Encoding]::UTF8.GetBytes(($resume|ConvertTo-Json -Depth 30 -Compress));$sf.Write($bytes,0,$bytes.Length)}finally{$sf.Dispose()}
       }
       $sepVerified=Invoke-Tb2000ScopedProof 'resume' $jobDir ([string]$job.id) $sepSnapshot
       if($sepVerified.inputsSha256 -cne $stageProof -or $sepVerified.sourceSha256 -cne $resume.sourceSha256){throw 'INVALID_OUTPUT'}
       Write-Host 'TB2000_SCOPED_SAME_JOB_FORM_VERIFIED'
       $preserved=Assert-Tb2000OwnerFile $out
       $originalRequest=Assert-Tb2000OwnerFile $requestPath
       $captured=Get-Content -LiteralPath $originalRequest.FullName -Raw | ConvertFrom-Json
       if($preserved.PSIsContainer -or $preserved.Length -lt 100 -or $preserved.Length -gt 25MB -or
          $resume.jobId -cne [string]$job.id -or $resume.scope.companyCode -cne '2000' -or
          $resume.scope.fiscalYear -ne $tbScope.fiscalYear -or $resume.scope.fiscalPeriod -ne $tbScope.fiscalPeriod -or
          $captured.companyCode -cne '2000' -or $captured.fiscalYear -ne $tbScope.fiscalYear -or $captured.fiscalPeriod -ne $tbScope.fiscalPeriod -or
          $stageProof -cnotmatch '^[a-f0-9]{64}$' -or $resume.sourceSha256 -cnotmatch '^[a-f0-9]{64}$' -or
          (Get-FileHash -LiteralPath $out -Algorithm SHA256).Hash.ToLowerInvariant() -cne [string]$resume.sourceSha256){
        throw 'INVALID_OUTPUT'
       }
       }
      }elseif($null -ne $revision){
       $from=$revision.Value
       if([string]$from.baseId -cnotmatch '^[a-f0-9-]{36}$' -or [string]$from.sourceSha256 -cnotmatch '^[a-f0-9]{64}$' -or [string]$from.sourceMode -cne 'SAP_LIVE'){throw 'INVALID_OUTPUT'}
       $asset=Send-Request @{action='revisionSource';kind=$job.kind;jobId=$job.id;lease=$job.lease}
       $sourceUrl=[Uri]$asset.sourceUrl
       $sourcePath="/storage/v1/object/sign/cost-tb-workbooks-production/$($tbScope.companyCode)/$($tbScope.fiscalYear)/$($tbScope.fiscalPeriod)/$($from.baseId)/$($from.sourceSha256).xlsx"
       if($sourceUrl.Scheme -cne 'https' -or $sourceUrl.Authority -cne 'qkduwopjxagzcdvzsddf.supabase.co' -or $sourceUrl.UserInfo -or $sourceUrl.Fragment -or $sourceUrl.AbsolutePath -cne $sourcePath -or -not $sourceUrl.Query.StartsWith('?token=')){throw 'INVALID_OUTPUT'}
       $null=Invoke-WebRequest -Method Get -Uri $sourceUrl -OutFile $out -TimeoutSec 90 -MaximumRedirection 0 -UseBasicParsing
       if((Get-FileHash -LiteralPath $out -Algorithm SHA256).Hash.ToLowerInvariant() -cne [string]$from.sourceSha256){throw 'INVALID_OUTPUT'}
      }else{
      if($stagePhase -ceq 'SAP_CAPTURE' -and ((Test-Path -LiteralPath $requestPath) -or (Test-Path -LiteralPath $out))){throw 'INVALID_OUTPUT'}
      }
      if(-not $recovery -and (($stagePhase -cne 'FORM_RESUME' -and $null -eq $revision) -or ($Tb7000FormStaging -and $stagePhase -ceq 'FORM_RESUME'))){
      $tba=(Resolve-Path -LiteralPath ([string]$tbConfig.adapterPath)).Path
      if($previewForm -and (Get-FileHash -LiteralPath $tba -Algorithm SHA256).Hash.ToLowerInvariant() -cne [string]$tbConfig.adapterSha256){throw 'INVALID_OUTPUT'}
      if($stagePhase -cne 'FORM_RESUME'){$tbScope | ConvertTo-Json -Compress | Set-Content -LiteralPath $requestPath -Encoding UTF8}

      $tbArgs=@('-NoProfile','-NonInteractive','-File',('"'+$tba+'"'),'-RequestPath',('"'+$requestPath+'"'),'-WorkbookPath',('"'+$out+'"'),'-SapProfilePath',('"'+(Resolve-Path -LiteralPath $SapProfilePath).Path+'"'))
      if($Tb7000FormStaging){
       $tbArgs+=@('-StagePhase',$stagePhase,'-OriginalJobId',([string]$job.id))
      }
      $exe=if($PSVersionTable.PSEdition -eq 'Core'){'pwsh.exe'}else{'powershell.exe'}
      $savedCaptureFlag=$env:SIG_ACTIVA_TB7000_PREVIEW_MB51_CAPTURE
      try{
       $env:SIG_ACTIVA_TB7000_PREVIEW_MB51_CAPTURE=if($Tb7000FormStaging -and $tb7000NoGiReady -and $stagePhase -ceq 'SAP_CAPTURE'){'PRESERVE_KOB1_FOR_MB51_PROOF'}else{$null}
       $tbProcess=Start-Process -FilePath (Join-Path $PSHOME $exe) -ArgumentList $tbArgs -PassThru -WindowStyle Hidden
      }finally{$env:SIG_ACTIVA_TB7000_PREVIEW_MB51_CAPTURE=$savedCaptureFlag}
      try{
       $deadline=[Diagnostics.Stopwatch]::StartNew()
       while(-not $tbProcess.WaitForExit(12000)){
        if($deadline.Elapsed.TotalMinutes -ge 23){throw 'SCRIPT_TIMEOUT'}
        if(-not $offline2000 -and $null -eq $retry26){try{$null=Heartbeat 'RUNNING'}catch{Write-Status 'DISCONNECTED'}}
       }
       $expectedExit=if($Tb7000FormStaging -and $stagePhase -ceq 'SAP_CAPTURE'){20}else{0}
       if($tbProcess.ExitCode -ne $expectedExit){throw 'SCRIPT_FAILED'}
      } finally {
       if(-not $tbProcess.HasExited){try{$tbProcess.Kill()}catch{}}
       $tbProcess.Dispose()
      }
      }
      if($stagePhase -ceq 'SAP_CAPTURE' -or $recovery){
       if($Tb7000FormStaging){
        if(Test-Path -LiteralPath $out){throw 'INVALID_OUTPUT'}
        $capturedHash=(Invoke-Tb7000FormEvidence $jobDir $requestPath ([string]$job.id)).sourceSha256
       }else{
       $capturedFile=Assert-Tb2000OwnerFile $out
       if($capturedFile.PSIsContainer -or $capturedFile.Length -lt 100 -or $capturedFile.Length -gt 25MB){throw 'INVALID_OUTPUT'}
       $capturedHash=(Invoke-Tb2000ScopedProof 'capture' $jobDir ([string]$job.id)).sourceSha256
       Write-Host 'TB2000_SCOPED_NATIVE_CAPTURE_SEALED'
       }
       $payload=@{action='captureForForm';kind=$job.kind;jobId=$job.id;lease=$job.lease;sourceSha256=$capturedHash;mode='SAP_LIVE'}
       if($Tb7000FormStaging -and $tb7000NoGiReady){
        $cap=Get-Content -LiteralPath (Join-Path $jobDir 'tb7000-native\verified-sap-capture.json') -Raw|ConvertFrom-Json
        $kob=$cap.reports.KOB1_COAL_GI
        $pending=$kob.PSObject.Properties['mediumProductionGiEvidenceRequired']
        if($pending){
         if($pending.Value -isnot [bool] -or -not $pending.Value){throw 'INVALID_OUTPUT'}
         $bridge=Join-Path $PSScriptRoot 'Invoke-Tb7000Mb51Collector.ps1'
         $ng=$tbConfig.mb51NativeProof
         if((Get-FileHash -LiteralPath $bridge -Algorithm SHA256).Hash.ToLowerInvariant() -cne $ng.bridgeSha256){throw 'INVALID_OUTPUT'}
         if((Get-SapReadiness) -cne 'READY'){throw 'SAP_DEFER'}
         if($recovery){Write-Host 'TB7000_RECOVERY_MB51_START'}
         try{
          $capturedProof=& $bridge -ConfigPath $ng.configPath -ConfigSha256 $ng.configSha256 -Stage SAP_CAPTURE -OriginalJobId ([string]$job.id) -JobRoot $jobDir -SapProfilePath $SapProfilePath
         }catch{
          if($recovery){
           $e=$_.Exception.Message
           $nativeCodes='NATIVE_DETAIL_UNAVAILABLE'
           if($e -cmatch '^Native MB51 capture not verified: ([A-Z0-9_, ]{1,1024})$'){$nativeCodes=$Matches[1]}
           Write-Warning ('TB7000_RECOVERY_MB51_STOP='+$nativeCodes+';LINE='+$_.InvocationInfo.ScriptLineNumber)
          }
          throw
         }
         if($recovery){Write-Host 'TB7000_RECOVERY_MB51_COMPLETE'}
         $noGi=$capturedProof | ConvertFrom-Json
         if($noGi.sourceSha256 -cne $capturedHash -or $noGi.collectorSha256 -cne $tb7000NoGiDriverSha){throw 'INVALID_OUTPUT'}
         $payload.dmoNoProductionGi=$noGi
        }
       }
       if($recovery){
        if(-not $payload.ContainsKey('dmoNoProductionGi') -or $capturedHash -cne $fullCaptureRecovery.sourceSha256 -or
           (Get-FileHash -LiteralPath (Join-Path $jobDir 'tb7000-native\verified-sap-capture.json') -Algorithm SHA256).Hash.ToLowerInvariant() -cne $fullCaptureRecovery.nativeCheckpointSha256){throw 'FULL_NATIVE_RECOVERY_ORIGINAL_SHA'}
        $payload.recoveryCheckpointKind='FULL_NATIVE'
        $payload.recoveryPlanSha256=$Tb7000FullRecoveryPlanSha256
        $payload.recoveryNativeCheckpointSha256=$fullCaptureRecovery.nativeCheckpointSha256
        $payload.tbFullCaptureRecoveryCapable=$true
        Write-Host 'TB7000_RECOVERY_SUBMIT_CAPTURE'
       }
       $ack=Send-Result $payload
       if($ack.id -cne $job.id -or $ack.status -cne 'WAITING_FORM'){throw 'INVALID_OUTPUT'}
       Write-Host "Job $($job.id): WAITING_FORM"
       continue
      }
      if($null -ne $plan){
       if(-not $tbCompactCapable -or -not (Test-Path -LiteralPath $out -PathType Leaf)){throw 'INVALID_OUTPUT'}
       $masterPath=Join-Path $jobDir 'compact-master.json'
       if($formRetry){
        if($formRetry.attempt -isnot [int] -and $formRetry.attempt -isnot [long]){throw 'INVALID_OUTPUT'}
        if($formRetry.attempt -ne 1 -or @($formRetry.PSObject.Properties).Count -ne 5 -or
           $formRetry.sourceSha256 -cne [string]$resume.sourceSha256 -or $formRetry.inputsSha256 -cne $stageProof -or
           $formRetry.beforeMappingSha256 -cnotmatch '^[a-f0-9]{64}$' -or $formRetry.mappingSha256 -cnotmatch '^[a-f0-9]{64}$'){
         throw 'INVALID_OUTPUT'
        }
        $prior=Assert-Tb2000OwnerFile $masterPath
        if($prior.PSIsContainer -or $prior.Length -lt 2 -or $prior.Length -gt 160MB){throw 'INVALID_OUTPUT'}
        foreach($name in @('compact-master-repair-1.json','result.json','cost-package.json','cost-package.sha256','cost-evidence.json.gz','cost-revision.xlsx')){
         if(Test-Path -LiteralPath (Join-Path $jobDir $name)){throw 'INVALID_OUTPUT'}
        }
        $helper=Join-Path $PSScriptRoot 'Verify-Tb2000ScopedForm.mjs'
        if((Get-FileHash -LiteralPath $helper -Algorithm SHA256).Hash.ToLowerInvariant() -cne $tbConfig.formEvidenceSha256){throw 'INVALID_OUTPUT'}
        $verdict=($plan.Value|ConvertTo-Json -Depth 30 -Compress) | & $node $helper 'compare-master' $prior.FullName $formRetry.beforeMappingSha256 $formRetry.mappingSha256
        if($LASTEXITCODE -ne 0 -or $verdict -cne 'TB2000_OFFLINE_RETRY_MASTER_OK'){throw 'INVALID_OUTPUT'}
        $masterPath=Join-Path $jobDir 'compact-master-repair-1.json'
        $manifest=@{desktopMaster=$plan.Value;formRetry=$formRetry} | ConvertTo-Json -Depth 30 -Compress
        $stream=[IO.File]::Open($masterPath,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
        try{
         $buffer=[Text.Encoding]::UTF8.GetBytes($manifest)
         $stream.Write($buffer,0,$buffer.Length)
        }finally{$stream.Dispose()}
       }else{
        if($previewForm -and (Test-Path -LiteralPath $masterPath)){throw 'INVALID_OUTPUT'}
        $masterPacket=@{desktopMaster=$plan.Value}
        if($verifiedNoGi){$masterPacket.dmoNoProductionGiVerifierReceipt=$verifiedNoGi}
        $masterPacket | ConvertTo-Json -Depth 30 -Compress | Set-Content -LiteralPath $masterPath -Encoding UTF8
       }
       if($previewForm -and (Get-FileHash -LiteralPath $engineEntry -Algorithm SHA256).Hash.ToLowerInvariant() -cne [string]$tbConfig.engineSha256){throw 'INVALID_OUTPUT'}
       if($previewForm){Assert-Tb2000EngineExecutable $engineEntry ([string]$tbConfig.engineExecutableSha256)}
       $engineArgs=@(('"' + $engineEntry + '"'),('"' + $masterPath + '"'),('"' + $jobDir + '"'),('"' + $out + '"'))
       $engineProcess=Start-Process -FilePath $node -ArgumentList $engineArgs -WindowStyle Hidden -PassThru
       try{
        $engineDeadline=[Diagnostics.Stopwatch]::StartNew()
        while(-not $engineProcess.WaitForExit(12000)){
         if($engineDeadline.Elapsed.TotalMinutes -ge 2){throw 'SCRIPT_TIMEOUT'}
         if(-not $offline2000 -and $null -eq $retry26){try{$null=Heartbeat 'RUNNING'}catch{Write-Status 'DISCONNECTED'}}
        }
        if($engineProcess.ExitCode -ne 0){throw 'INVALID_OUTPUT'}
       } finally {
        if(-not $engineProcess.HasExited){try{$engineProcess.Kill()}catch{}}
        $engineProcess.Dispose()
       }
       if($Tb7000FormStaging){
       $null=Assert-Tb2000OwnerFile $out
       $afterForm=Invoke-Tb7000FormEvidence $jobDir $requestPath ([string]$job.id) $snapshot $recomputedNoGi
       if($afterForm.inputsSha256 -cne $stageProof -or $afterForm.sourceSha256 -cne $resume.sourceSha256){throw 'INVALID_OUTPUT'}
      }
      if($sepSnapshot){
       $sepAfter=Invoke-Tb2000ScopedProof 'resume' $jobDir ([string]$job.id) $sepSnapshot
       if($sepAfter.inputsSha256 -cne $stageProof -or $sepAfter.sourceSha256 -cne $resume.sourceSha256){throw 'INVALID_OUTPUT'}
      }
      $packet=Join-Path $jobDir 'cost-package.json'
       if(-not (Test-Path -LiteralPath $packet -PathType Leaf) -or (Get-Item -LiteralPath $packet).Length -gt 900000){throw 'INVALID_OUTPUT'}
       $compactJson=Get-Content -LiteralPath $packet -Raw -Encoding UTF8
       $sourceHash=(Get-FileHash -LiteralPath $out -Algorithm SHA256).Hash.ToLowerInvariant()
       $digest=(Get-FileHash -LiteralPath $packet -Algorithm SHA256).Hash.ToLowerInvariant()
       $result=@{scope=$tbScope;mode=$tbConfig.mode;sha256=$digest;sourceSha256=$sourceHash;compactJson=$compactJson}
       $archive=$tb.PSObject.Properties['archiveRequired']
       if($null -ne $archive -and $archive.Value -eq $true){
        $toStore=$out
        $digestToStore=$sourceHash
        $uploadRequest=@{action='prepareWorkbook';kind=$job.kind;jobId=$job.id;lease=$job.lease;sourceSha256=$sourceHash}
        if($stagePhase -ceq 'FORM_RESUME'){
         if(-not $Tb7000FormStaging -and $sourceHash -cne [string]$resume.sourceSha256){throw 'INVALID_OUTPUT'}
         $uploadRequest.mode='SAP_LIVE'
         $uploadRequest.inputsSha256=$stageProof
         $result.inputsSha256=$stageProof
         if($verifiedNoGi){
          if($afterForm.dmoNoProductionGiVerifiedSha256 -cne $stageProof){throw 'INVALID_OUTPUT'}
          $uploadRequest.dmoNoProductionGiVerifiedSha256=$stageProof
          $result.dmoNoProductionGiVerifiedSha256=$stageProof
         }
         if(@($plan.Value.adjustments).Count -gt 0){
          $toStore=Join-Path $jobDir 'cost-revision.xlsx'
          $null=Assert-Tb2000OwnerFile $toStore
          $digestToStore=(Get-FileHash -LiteralPath $toStore -Algorithm SHA256).Hash.ToLowerInvariant()
          if($digestToStore -ceq $sourceHash){throw 'INVALID_OUTPUT'}
          $uploadRequest.workbookSha256=$digestToStore
          $result.workbookSha256=$digestToStore
         }
        }elseif($null -ne $revision){
         $toStore=Join-Path $jobDir 'cost-revision.xlsx'
         if(-not (Test-Path -LiteralPath $toStore -PathType Leaf)){throw 'INVALID_OUTPUT'}
         $digestToStore=(Get-FileHash -LiteralPath $toStore -Algorithm SHA256).Hash.ToLowerInvariant()
         $uploadRequest.workbookSha256=$digestToStore
         $result.workbookSha256=$digestToStore
         $result.mode=[string]$from.sourceMode
        }
        if((Get-Item -LiteralPath $toStore).Length -gt 25MB){throw 'INVALID_OUTPUT'}
        try {
         $slot=Send-Result $uploadRequest
         $ready=$slot.PSObject.Properties['alreadyUploaded']
         if($null -eq $ready -or $ready.Value -ne $true){
          $upload=[Uri]$slot.uploadUrl
          $bucket=if($previewForm){'cost-tb-workbooks-staging'}else{'cost-tb-workbooks-production'}
          $hostName=if($previewForm){'hrphqahroytajufkfkxg.supabase.co'}else{'qkduwopjxagzcdvzsddf.supabase.co'}
          $expected="/storage/v1/object/upload/sign/$bucket/$($tbScope.companyCode)/$($tbScope.fiscalYear)/$($tbScope.fiscalPeriod)/$($job.id)/$digestToStore.xlsx"
          if($upload.Scheme -cne 'https' -or $upload.Authority -cne $hostName -or $upload.UserInfo -or $upload.Fragment -or $upload.AbsolutePath -cne $expected -or -not $upload.Query.StartsWith('?token=')){throw 'Invalid workbook target.'}
          try {
           $null=Invoke-WebRequest -Method Put -Uri $upload -InFile $toStore -ContentType 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' -Headers @{'x-upsert'='false'} -TimeoutSec 90 -MaximumRedirection 0 -UseBasicParsing
          }catch{
           $response=$_.Exception.Response
           if($null -eq $response -or [int]$response.StatusCode -notin @(400,409)){throw}
           # A conflicting upload must still pass the API's digest verification.
          }
         }
        }catch{throw 'WORKBOOK_ARCHIVE_FAILED'}
       }
      }else{
       if(-not (Test-Path -LiteralPath $out -PathType Leaf) -or (Get-Item -LiteralPath $out).Length -gt 2MB){throw 'INVALID_OUTPUT'}
       $bytes=[IO.File]::ReadAllBytes($out)
       $hash=[Security.Cryptography.SHA256]::Create()
       try {$digest=([BitConverter]::ToString($hash.ComputeHash($bytes))).Replace('-','').ToLowerInvariant()} finally {$hash.Dispose()}
       $result=@{scope=$tbScope;mode=$tbConfig.mode;sha256=$digest;workbook=[Convert]::ToBase64String($bytes)}
      }
     }else{
     if($null -eq $entry -or $job.kind -ne 'HPP_EXTRACT'){throw 'INVALID_OUTPUT'}
     $handler=$entry.Value
     $params=$job.parameters
     if([int]$params.year -lt 2000 -or [int]$params.year -gt 2100 -or [int]$params.period -lt 1 -or [int]$params.period -gt 12){throw 'INVALID_OUTPUT'}
     if($handler.mode -eq 'Synthetic'){
      $rows=@($params.scope | ForEach-Object {@{code=[string]$_.code;name=[string]$_.name;plant=[string]$_.plant;cogm='1000.125';deliveryQty='10'}})
      $result=@{year=[int]$params.year;period=[int]$params.period;mode='SYNTHETIC';rows=$rows}
     }elseif($handler.mode -eq 'LocalAdapter'){
      $state=Get-SapReadiness
      if($state -ne 'READY'){throw 'SAP_DEFER'}
      $AdapterPath=(Resolve-Path -LiteralPath ([string]$handler.adapterPath)).Path
      if([IO.Path]::GetExtension($AdapterPath) -ne '.ps1'){throw 'INVALID_OUTPUT'}
      $params | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath $requestPath -Encoding UTF8
      if(Test-Path -LiteralPath $resultPath){Remove-Item -LiteralPath $resultPath -Force}
      $argList=@('-NoProfile','-NonInteractive','-File',('"'+$AdapterPath+'"'),'-RequestPath',('"'+$requestPath+'"'),'-ResultPath',('"'+$resultPath+'"'))
      $exe=if($PSVersionTable.PSEdition -eq 'Core'){'pwsh.exe'}else{'powershell.exe'}
      $priorProfile=$env:SIG_ACTIVA_HPP_SAP_PROFILE
      try{
       $env:SIG_ACTIVA_HPP_SAP_PROFILE=(Resolve-Path -LiteralPath $SapProfilePath).Path
       $p=Start-Process -FilePath (Join-Path $PSHOME $exe) -ArgumentList $argList -PassThru -WindowStyle Hidden
      }finally{$env:SIG_ACTIVA_HPP_SAP_PROFILE=$priorProfile}
      if($null -eq $p){throw 'SCRIPT_FAILED'}
      $deadline=[Diagnostics.Stopwatch]::StartNew()
      try{
       while(-not $p.WaitForExit(12000)){
        if($deadline.Elapsed.TotalMinutes -ge 25){throw 'SCRIPT_TIMEOUT'}
        if(-not $offline2000 -and $null -eq $retry26){try{$null=Heartbeat 'RUNNING'}catch{Write-Status 'DISCONNECTED'}}
       }
       if($p.ExitCode -ne 0){
        $state=Get-SapReadiness
        if($state -eq 'WAITING_LOGIN'){throw 'SAP_DEFER'}
        throw 'SCRIPT_FAILED'
       }
      }finally{
       if(-not $p.HasExited){try{$p.Kill()}catch{}}
       $p.Dispose()
      }
      if(-not (Test-Path -LiteralPath $resultPath) -or (Get-Item -LiteralPath $resultPath).Length -gt 3MB){throw 'INVALID_OUTPUT'}
      $result=Get-Content -LiteralPath $resultPath -Raw | ConvertFrom-Json
      if($result.mode -ne 'SAP_SCRIPT' -or $result.year -ne $params.year -or $result.period -ne $params.period){throw 'INVALID_OUTPUT'}
     }else{throw 'INVALID_OUTPUT'}
     }
    }catch{
     $result=$null
     if($null -ne $fullCaptureRecovery -or $null -ne $retry26){
      $code=$_.FullyQualifiedErrorId
      if($code -cnotmatch '^[A-Za-z0-9_,.]{1,100}$'){$code='SANITIZED'}
      Write-Warning ('TB7000_RECOVERY_GUARD_FAILURE='+$code+';LINE='+$_.InvocationInfo.ScriptLineNumber)
     }
     if($offline2000){Write-Warning ('TB2000_OFFLINE_RETRY_FAILED_LINE='+$_.InvocationInfo.ScriptLineNumber)}
     if($_.Exception.Message -eq 'SAP_DEFER' -and -not $offline2000){
      $null=Send-Request @{action='defer';kind=$job.kind;jobId=$job.id;lease=$job.lease;state=$state}
      $null=Heartbeat $state
     }else{
      $code='LOCAL_ERROR'
      if($_.Exception.Message -in @('SCRIPT_TIMEOUT','SCRIPT_FAILED','INVALID_OUTPUT','WORKBOOK_ARCHIVE_FAILED')){$code=$_.Exception.Message}
      $null=Send-Request @{action='fail';kind=$job.kind;jobId=$job.id;lease=$job.lease;code=$code}
      Write-Warning "Extraction failed: $code"
     }
    }
    if($null -ne $result){
     if($job.kind -ceq 'COST_TB_EXTRACT'){
      if($result.ContainsKey('compactJson')){
       $complete=@{action='complete';kind=$job.kind;jobId=$job.id;lease=$job.lease;scope=$result.scope;mode=$result.mode;sha256=$result.sha256;sourceSha256=$result.sourceSha256;compactJson=$result.compactJson}
       if($result.ContainsKey('inputsSha256')){$complete.inputsSha256=$result.inputsSha256}
       if($result.ContainsKey('workbookSha256')){$complete.workbookSha256=$result.workbookSha256}
       if($result.ContainsKey('dmoNoProductionGiVerifiedSha256')){$complete.dmoNoProductionGiVerifiedSha256=$result.dmoNoProductionGiVerifiedSha256}
       $ack=Send-Result $complete
      }else{
       $ack=Send-Result @{action='complete';kind=$job.kind;jobId=$job.id;lease=$job.lease;scope=$result.scope;mode=$result.mode;sha256=$result.sha256;workbook=$result.workbook}
      }
     }else{
      $ack=Send-Result @{action='complete';kind=$job.kind;jobId=$job.id;lease=$job.lease;result=$result}
     }
     Write-Host "Job $($job.id): $($ack.status)"
     if(-not $offline2000 -and $null -eq $retry26){$null=Heartbeat (Get-SapReadiness)}
    }
   }
  }catch{
   Write-Status 'DISCONNECTED'
   Write-Warning 'Request not confirmed. Check SIG Activa connection, token and deployment protection.'
  }
  if(-not $Once){
   for($second=0;$second -lt 15;$second++){
    if(Test-Path -LiteralPath (Join-Path $PSScriptRoot 'pause-agent.flag')){break}
    Start-Sleep -Seconds 1
   }
  }
  if(Test-Path -LiteralPath (Join-Path $PSScriptRoot 'pause-agent.flag')){break}
 }while(-not $Once)
}finally{
 try{if($owns){Write-Status 'STOPPED'}}finally{if($owns){$mutex.ReleaseMutex()};$mutex.Dispose()}
}
