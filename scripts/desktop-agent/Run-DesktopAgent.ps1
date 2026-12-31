[CmdletBinding()]
param(
 [Parameter(Mandatory=$true)][string]$BaseUrl,
 [Parameter(Mandatory=$true)][string]$CatalogPath,
 [string]$TokenFile,
 [string]$SapProfilePath,
 [string]$PreviewBypassFile,
 [string]$SettlementConfigPath,
 [string]$SettlementWorkRoot,
 [switch]$SaveToken,
 [switch]$Once,
 [switch]$OtaStartupProbe,
 [string]$OtaPinnedOrigin,
 [string]$OtaRuntimeRoot,
 [string]$OtaStopRequestPath,
 [string]$OtaStopNonce,
 [string]$OtaPreviewOidcFile,
 [switch]$OtaPilotNoBusiness
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
$uri=[Uri]$BaseUrl
if($uri.Scheme -ne 'https' -or $uri.UserInfo -or $uri.Query -or $uri.Fragment -or $uri.AbsolutePath -ne '/') { throw 'Use the exact approved HTTPS application origin, without path or query.' }
$endpoint=$uri.GetLeftPart([UriPartial]::Authority)+'/api/desktop-agent'
$agentRuntimeRoot=$PSScriptRoot
$otaStaging=$false
$otaNoBusiness=$false
$otaProofSent=$false
$script:otaLastContact=$null
function Write-AgentWarning([string]$Message){
 if($OtaStartupProbe -and -not $otaProofSent){[Console]::Error.WriteLine('WARNING: '+$Message)}
 else{Write-Warning $Message}
}
$otaInput=$null
$otaBootIdentity=@{bootId=$null;seq=$null;digest=$null}
if(-not $OtaStartupProbe -and ($OtaPinnedOrigin -or $OtaRuntimeRoot -or $OtaStopRequestPath -or $OtaStopNonce -or $OtaPreviewOidcFile -or $OtaPilotNoBusiness)){throw 'OTA_PROBE_SCOPE'}
if($OtaStartupProbe){
 if($Once -or $SaveToken -or -not $TokenFile -or -not $OtaPinnedOrigin -or
    $uri.GetLeftPart([UriPartial]::Authority) -cne $OtaPinnedOrigin -or
    -not [Console]::IsInputRedirected -or -not [Console]::IsOutputRedirected){throw 'OTA_PROBE_SCOPE'}
 if(-not $OtaRuntimeRoot -or -not [IO.Path]::IsPathFullyQualified($OtaRuntimeRoot) -or $OtaRuntimeRoot.StartsWith('\\')){throw 'OTA_RUNTIME_ROOT'}
 $runtime=Get-Item -LiteralPath $OtaRuntimeRoot -ErrorAction Stop
 if(-not $runtime.PSIsContainer -or ($runtime.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'OTA_RUNTIME_ROOT'}
 $agentRuntimeRoot=$runtime.FullName
 $otaStaging=$uri.GetLeftPart([UriPartial]::Authority) -cmatch '^https://sig-activa-[a-z0-9]{9}-hudas-projects-b6a5213c\.vercel\.app$'
 if($OtaPilotNoBusiness -and $uri.AbsoluteUri -cne 'https://sigactiva.vercel.app/'){throw 'OTA_PILOT_SCOPE'}
 $otaNoBusiness=$otaStaging -or $OtaPilotNoBusiness
 $proofHelper=Get-Item -LiteralPath (Join-Path $agentRuntimeRoot 'ota\Publish-OtaWorkerStartupProof.ps1') -ErrorAction Stop
 if($proofHelper.PSIsContainer -or ($proofHelper.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'OTA_PROBE_SOURCE'}
 . $proofHelper.FullName
 $otaInput=[IO.StreamReader]::new([Console]::OpenStandardInput())
}
# The replacement launcher may request a cooperative exit for its exact probe worker.
# This channel is independent of the operator pause flag and is checked only between jobs.
function Test-OtaStopDirectory([string]$Path){
 try {
  $item=Get-Item -LiteralPath $Path -Force -ErrorAction Stop
  while($item){
   if($item -isnot [IO.DirectoryInfo] -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){return $false}
   $item=$item.Parent
  }
  return $true
 }catch{return $false}
}
$otaStopDir=$null
if($OtaStopRequestPath -or $OtaStopNonce){
 if($OtaStopNonce -cnotmatch '^[a-f0-9]{32}$' -or -not $OtaStopRequestPath){throw 'OTA_STOP_SCOPE'}
 $slot=[IO.DirectoryInfo]::new($PSScriptRoot)
 $slots=$slot.Parent
 if(-not $slots -or $slots.Name -cne 'slots' -or -not $slots.Parent -or
    -not (Test-OtaStopDirectory $slot.FullName)){throw 'OTA_STOP_SCOPE'}
 $otaStopDir=Join-Path $slots.Parent.FullName 'stop'
 $expected=Join-Path $otaStopDir ($OtaStopNonce+'.stop')
 if(-not [IO.Path]::IsPathFullyQualified($OtaStopRequestPath) -or
    -not [string]::Equals($expected,$OtaStopRequestPath,[StringComparison]::OrdinalIgnoreCase) -or
    -not (Test-OtaStopDirectory $otaStopDir)){throw 'OTA_STOP_SCOPE'}
 $OtaStopRequestPath=$expected
}
function Test-OtaReplacementStop {
 if(-not $otaStopDir -or -not (Test-OtaStopDirectory $otaStopDir)){return $false}
 try {
  $request=Get-Item -LiteralPath $OtaStopRequestPath -Force -ErrorAction Stop
  if($request.PSIsContainer -or ($request.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $request.Length -ne 32){return $false}
  $stream=[IO.File]::Open($OtaStopRequestPath,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
  try{
   if($stream.Length -ne 32){return $false}
   $bytes=[byte[]]::new(32)
   $stream.ReadExactly($bytes)
   return ([Text.Encoding]::ASCII.GetString($bytes) -ceq $OtaStopNonce)
  }finally{$stream.Dispose()}
 }catch{return $false}
}
$catalog=Get-Content -LiteralPath $CatalogPath -Raw | ConvertFrom-Json
if($catalog.protocol -ne 1){throw 'Unsupported local catalog protocol.'}
$tbEntry=$catalog.handlers.PSObject.Properties['COST_TB_EXTRACT']
$tbCapable=$false
$tbCompactCapable=$false
$tbCompanyCodes=@()
$tbManaged7000=$false
$tbManaged2000=$false
$managedTb=Join-Path $PSScriptRoot 'tb-live\Run-ManagedTbLiveAdapter.ps1'
if(-not $otaNoBusiness -and $null -ne $tbEntry){
 $tbConfig=$tbEntry.Value
 try {
 if($tbConfig.productionOrigin -cne $uri.AbsoluteUri -or $uri.AbsoluteUri -cne 'https://sigactiva.vercel.app/' -or $PreviewBypassFile -or -not $TokenFile -or -not $SapProfilePath){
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
   $adapterPath=Get-Item -LiteralPath $tbConfig.adapterPath
   if($adapterPath.PSIsContainer -or ($adapterPath.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
       [string]$tbConfig.adapterSha256 -cnotmatch '^[a-f0-9]{64}$' -or
       (Get-FileHash -LiteralPath $adapterPath.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne [string]$tbConfig.adapterSha256){
      throw 'Approved local TB adapter hash did not match.'
   }
   $configFile=Join-Path $agentRuntimeRoot 'TB2000-November-2026\production-tb-local.json'
   if((Get-FileHash -LiteralPath $configFile).Hash.ToLowerInvariant() -cne [string]$tbConfig.configurationSha256){throw 'Production TB configuration digest mismatch'}
   $installVars=Get-Content -LiteralPath $configFile -Raw|ConvertFrom-Json -AsHashtable
   foreach($k in $installVars.Keys){if($k -notmatch '^SIG_ACTIVA_TB_(SAP_LIVE_MANIFEST)$|^SIG_ACTIVA_TB(?:7000|2000)_[A-Z0-9_]+$'){throw 'Unexpected production TB setting'};[Environment]::SetEnvironmentVariable($k,[string]$installVars[$k],'Process')}
   $engineBody=Join-Path (Split-Path -Parent $engineEntry) 'build-cost-structure-executable.cjs'
   if((Get-FileHash -LiteralPath $engineBody).Hash.ToLowerInvariant() -cne [string]$tbConfig.engineSha256){throw 'Portable Engine 1 digest mismatch'}
   $tbCompanyCodes=@()
   $exactManagedAdapter=(Test-Path -LiteralPath $managedTb -PathType Leaf) -and
      [string]$tbConfig.adapterSha256 -ceq '23e1ac65fd5434f99945021d0e2accc2e5bef0fc2ed58a09b5c40165025b1ce7'
   try{
    & $adapterPath.FullName -CheckConfiguration -PilotCompanyCode 7000 3>&1 6>&1 | ForEach-Object {if($_ -is [Management.Automation.WarningRecord]){Write-AgentWarning $_.Message}}
    if($exactManagedAdapter){
     # The proven original KOB1 runner and managed overlay both require the
     # same six pinned private GHoPO sources. Verify once before advertising.
     $check=Join-Path $PSScriptRoot 'tb-live\Prepare-TbSessionOverlay.py'
     $ghopoStatus=& $env:SIG_ACTIVA_TB7000_PYTHON -I -B $check --check-ghopo 2>$null
     if($LASTEXITCODE -ne 0 -or "$ghopoStatus".Trim() -cne 'TB7000_GHOPO_READY'){throw 'TB7000_GHOPO_SOURCE_NOT_READY'}
     $tbManaged7000=$true
    }
    $tbCompanyCodes+='7000'
   }catch{Write-AgentWarning 'TB 7000 approved local inputs not ready; other runners remain available.'}
   if($tbConfig.companyCodes -ccontains '2000') {
    try{& $adapterPath.FullName -CheckConfiguration -PilotCompanyCode 2000 3>&1 6>&1 | ForEach-Object {if($_ -is [Management.Automation.WarningRecord]){Write-AgentWarning $_.Message}};if($exactManagedAdapter){$tbManaged2000=$true};$tbCompanyCodes+='2000'}
    catch{Write-AgentWarning 'TB 2000 adapter not ready; other runners remain available.'}
   }
   if(-not $tbCompanyCodes.Count){throw 'No configured TB company is ready'}
   $node=$env:SIG_ACTIVA_TB7000_NODE
   if(-not (Test-Path -LiteralPath $node -PathType Leaf) -or [IO.Path]::GetFileName($node) -ine 'node.exe'){throw 'Installed Node is not available'}
   $tbCompactCapable=$true
 } else { throw 'Production TB requires the local workbook engine.' }
 } catch {
  $tbCapable=$false
  $tbCompactCapable=$false
  $tbManaged7000=$false
  $tbManaged2000=$false
  Write-AgentWarning 'TB adapter not ready; existing HPP and Settlement remain available.'
 }
}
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
if($OtaPreviewOidcFile){
 . (Join-Path $agentRuntimeRoot 'ota\NativeLauncher.ps1')
 if($PreviewBypassFile -or -not (Test-OtaChannelOrigin 'staging' ($uri.GetLeftPart([UriPartial]::Authority)))){throw 'OTA_PREVIEW_SCOPE'}
}
if($PreviewBypassFile){
 # Optional Vercel protection bypass, provided by authorized deployment owner.
 # Local DPAPI-encrypted SecureString file, never Git or command line secret.
 $bypass=Reveal (Get-Content -LiteralPath $PreviewBypassFile | ConvertTo-SecureString)
 $headers['x-vercel-protection-bypass']=$bypass
}
function Send-Request($payload){
 if($otaNoBusiness -and $payload.action -cne 'heartbeat'){throw 'OTA_PILOT_BLOCKED_BUSINESS_REQUEST'}
 $payload.protocol=1
 $payload.tbCompactCapable=$tbCompactCapable
 $payload.tbArchiveCapable=$tbCompactCapable
 $payload.tbRevisionCapable=$tbCompactCapable
 if($tbCapable){$payload.tbCapable=$true;$payload.tbCompanyCode='7000';$payload.tbCompanyCodes=@($tbCompanyCodes)}
 $json=ConvertTo-Json -InputObject $payload -Depth 15 -Compress
 if($OtaPreviewOidcFile){
  $headers['x-vercel-trusted-oidc-idp-token']=Read-OtaPreviewMachineCredential @{ExpectedChannel='staging';PreviewOidcFile=$OtaPreviewOidcFile}
 }
 Invoke-RestMethod -Method Post -Uri $endpoint -Headers $headers -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($json)) -TimeoutSec 15 -MaximumRedirection 0
}
function Send-Result($payload){
 for($i=0;$i -lt 3;$i++){
  try{return Send-Request $payload}
  catch{if($i -eq 2){throw};Start-Sleep -Seconds (2+3*$i)}
 }
}

$workRoot=Join-Path $env:LOCALAPPDATA $(if($otaStaging){'SIGActiva\DesktopAgentOtaStagingStatus'}else{'SIGActiva\DesktopAgent'})
$null=New-Item -Path $workRoot -ItemType Directory -Force
$statusPath=Join-Path $workRoot 'status.json'
# OTA is optional and only uses the local, installer-supplied handler. It never starts at logon.
$otaContext=$null
if(-not $Once -and -not $SaveToken -and -not $PreviewBypassFile -and $TokenFile -and
   ($uri.AbsoluteUri -ceq 'https://sigactiva.vercel.app/' -or $OtaStartupProbe)){
 try{
  $otaParent=Get-Item -LiteralPath (Join-Path $agentRuntimeRoot 'ota') -ErrorAction SilentlyContinue
  if($otaParent -and $otaParent.PSIsContainer -and -not ($otaParent.Attributes -band [IO.FileAttributes]::ReparsePoint)){
   $otaHelper=Get-Item -LiteralPath (Join-Path $otaParent.FullName 'Invoke-DesktopAgentOtaHeartbeat.ps1') -ErrorAction SilentlyContinue
   if($otaHelper -and -not $otaHelper.PSIsContainer -and -not ($otaHelper.Attributes -band [IO.FileAttributes]::ReparsePoint)){
    $otaHost=Get-Item -LiteralPath (Join-Path $otaParent.FullName 'Invoke-DesktopAgentOtaHandoffHost.ps1') -ErrorAction SilentlyContinue
    if($otaHost -and -not $otaHost.PSIsContainer -and -not ($otaHost.Attributes -band [IO.FileAttributes]::ReparsePoint)){
     . $otaHelper.FullName
     . $otaHost.FullName
     $adapters=Get-DesktopAgentOtaHandoffAdapters -RuntimeRoot $agentRuntimeRoot -RunnerPath $PSCommandPath -BaseUrl $uri.AbsoluteUri -TokenFile $TokenFile -CatalogPath $CatalogPath -SapProfilePath $SapProfilePath -BootIdentity $(if($OtaStartupProbe){$otaBootIdentity})
     if($adapters -is [System.Collections.IDictionary] -and $adapters['Send'] -is [scriptblock] -and $adapters['Observe'] -is [scriptblock] -and $adapters['StartOnce'] -is [scriptblock]){
      $otaContext=Get-DesktopAgentOtaContext -RuntimeRoot $agentRuntimeRoot -BaseUrl ($uri.GetLeftPart([UriPartial]::Authority)) -TokenFile $TokenFile -CatalogPath $CatalogPath -SapProfilePath $SapProfilePath -Send $adapters['Send'] -Observe $adapters['Observe'] -StartOnce $adapters['StartOnce']
     }
    }
   }
  }
 }catch{$otaContext=$null;Write-AgentWarning 'OTA is unavailable; normal Desktop Agent work remains enabled.'}
}
$mutex=[Threading.Mutex]::new($false,'Local\SIGActiva-DesktopAgent-Worker')
$owns=$false
$lastContact=$null
$profile=$null
$hpp=$catalog.handlers.PSObject.Properties['HPP_EXTRACT']
# Optional local opt-in; the existing desktop tray still launches the same worker.
if(-not $otaNoBusiness -and -not $SettlementConfigPath -and $uri.AbsoluteUri -ceq 'https://sigactiva.vercel.app/' -and $TokenFile){
 $installedConfig=Join-Path $agentRuntimeRoot 'settlement.production.json'
 if(Test-Path -LiteralPath $installedConfig -PathType Leaf){
  $SettlementConfigPath=$installedConfig
  $SettlementWorkRoot=Join-Path $env:LOCALAPPDATA 'SIGActiva\SettlementProductionJobs'
  $null=New-Item -Path $SettlementWorkRoot -ItemType Directory -Force
 }
}
$settlementOn=-not $otaNoBusiness -and $null -ne $SettlementConfigPath -and $SettlementConfigPath -ne ''
$settlementQueued=$false
if($settlementOn -and (-not $TokenFile -or $uri.AbsoluteUri -cne 'https://sigactiva.vercel.app/' -or
 -not [IO.Path]::IsPathFullyQualified($SettlementConfigPath) -or -not [IO.Path]::IsPathFullyQualified($SettlementWorkRoot))){
 throw 'Settlement requires the approved production origin, stored token, and local configuration.'
}
# Advertise the installed Settlement runner scope, not SAP account permissions.
function Get-InstalledSettlementCompanies {
 if(-not $settlementOn){return}
 try {
  $candidate=Get-Content -LiteralPath $SettlementConfigPath -Raw | ConvertFrom-Json
  if($candidate.PSObject.Properties['allowActualRun'].Value -ne $true){return}
  $configured=$candidate.PSObject.Properties['actualCompanies']
  if($null -eq $configured){return '2000'}
  if($configured.Value -isnot [array]){return}
  $companies=@($configured.Value)
  if($companies.Count -eq 0 -or @($companies | Where-Object {$_ -isnot [string] -or $_ -cnotin @('2000','7000')}).Count -gt 0){return}
  return $companies | Select-Object -Unique
 } catch { return }
}
$actualCompanyCodes=@(Get-InstalledSettlementCompanies)
$stayClock=[Diagnostics.Stopwatch]::StartNew()
$stayLastAttempt=0.0
$stayWasEnabled=$false
$script:stayOnlineLastSuccessUtc=$null
$script:stayOnlineState='OFF'
$script:sapVerificationWait=$false
$requiresSap=$false
if(-not $otaNoBusiness){
 . (Join-Path $agentRuntimeRoot 'RemoteSapLogin.ps1')
 . (Join-Path $PSScriptRoot 'StayOnlinePreference.ps1')
 $remoteSapLoginConfigured=$null -ne (Get-RemoteSapLoginConfig)
 $requiresSap=$remoteSapLoginConfigured -or $tbCapable -or $settlementOn -or ($null -ne $hpp -and $hpp.Value.mode -eq 'LocalAdapter')
}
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
 $status=@{state=$state;updatedUtc=[DateTime]::UtcNow.ToString('o');lastContactUtc=$script:lastContact;otaLastContactUtc=$script:otaLastContact;sapLoginNeeded=$sapLoginNeeded;stayOnlineLastSuccessUtc=$script:stayOnlineLastSuccessUtc;stayOnlineState=$script:stayOnlineState}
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
 $sapLoginCapable=-not $otaNoBusiness -and $null -ne $script:profile -and $null -ne (Get-RemoteSapLoginConfig)
 $payload=@{action='heartbeat';state=$state;sapLoginCapable=$sapLoginCapable;actualCompanyCodes=$actualCompanyCodes}
 if($null -ne $otaContext -and $state -cin @('READY','WAITING_LOGIN')){$payload.otaProtocol=1}
 $reply=Send-Request $payload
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
# The signed slot supplies the common lease and readiness code; the local
# installed configuration and token remain outside the slot.
. (Join-Path $PSScriptRoot 'Shared-SapLease.ps1')
function Test-LegacyTbReady {
 try {
  $status=& (Join-Path $PSScriptRoot 'Ensure-LegacyTbSapSession.ps1') -Connection $profile.connection -System $profile.system -Client $profile.client -SapUser $profile.sapUser -TimeoutSeconds 8
  return ($status -eq 'SAP_READY')
 }catch{return $false}
}
function Get-SharedSapPython {
 $configPath=if($SettlementConfigPath){$SettlementConfigPath}else{Join-Path $agentRuntimeRoot 'settlement.production.json'}
 $config=Get-Content -LiteralPath $configPath -Raw|ConvertFrom-Json
 if([IO.Path]::GetFullPath([string]$config.sapProfile) -ine [IO.Path]::GetFullPath($SapProfilePath) -or
    -not [IO.Path]::IsPathFullyQualified([string]$config.pythonExe) -or
    [IO.Path]::GetFileName([string]$config.pythonExe) -ine 'python.exe' -or
    -not (Test-Path -LiteralPath $config.pythonExe -PathType Leaf)){throw 'SAP_LEASE_CONFIGURATION'}
 return [string]$config.pythonExe
}
function Get-SapReadiness([switch]$Open){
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
 $pendingLease=$null
 $leaseCleanupBlocked=$false
 if(-not $OtaStartupProbe){Write-Host 'SIG Activa Desktop Agent. Press Ctrl+C to stop.'}
 do{
  if((Test-Path -LiteralPath (Join-Path $agentRuntimeRoot 'pause-agent.flag')) -or (Test-OtaReplacementStop)){break}
  $job=$null
  $sharedLease=$null
  $sharedPython=$null
  $priorSharedEnv=@{}
  $tbManagedClaim=$false
  $nextTbCompany=''
  $nextTbRevisionKnown=$false
  $nextTbIsRevision=$false
  try{
   $handoff=$null
   # Device-authenticated OTA runs before SAP readiness and before this worker takes any work.
   if($null -ne $otaContext -and (Test-SharedSapBrokerIdle)){
    try{
     $transport=& $otaContext.Send '/api/desktop-agent/ota' @{action='idleHeartbeat';protocol=1}
     if((Get-DesktopAgentOtaField $transport 'ok') -ne $true -or (Get-DesktopAgentOtaField $transport 'otaIdle') -ne $true){throw 'OTA_IDLE_HEARTBEAT_REJECTED'}
     $script:otaLastContact=[DateTime]::UtcNow.ToString('o')
     if((Test-Path -LiteralPath (Join-Path $agentRuntimeRoot 'pause-agent.flag')) -or (Test-OtaReplacementStop)){break}
     if($OtaStartupProbe -and -not $otaProofSent){
      $otaProofSent=Publish-OtaWorkerStartupProof -Enabled $true -OwnsWorkerMutex $owns -AcceptedHeartbeat $transport -State 'OTA_IDLE' -ContactUtc $script:otaLastContact -InputPipe $otaInput -OutputPipe ([Console]::Out) -BootIdentity $otaBootIdentity
      if(-not $otaProofSent){throw 'OTA_PROBE_NOT_READY'}
     }
     $handoff=Invoke-DesktopAgentOtaHeartbeat -Context $otaContext -Heartbeat $transport -State 'OTA_IDLE'
     if($handoff -ceq 'HANDOFF_ACCEPTED'){break}
    }catch{
     if($OtaStartupProbe -and -not $otaProofSent){throw}
     Write-AgentWarning 'OTA handoff not confirmed; desktop worker continues.'
    }
   }elseif($OtaStartupProbe -and -not $otaProofSent){throw 'OTA_IDLE_CONTEXT_MISSING'}
   if(Test-OtaReplacementStop){break}
   # SAP readiness remains part of normal business work, not OTA startup or scheduling.
   if($handoff -cne 'RECOVERY_PENDING'){
    # Do not take another job or hand SAP to another runner while the
    # previous acquisition process is still draining or cleanup is uncertain.
    if($null -ne $pendingLease){
     if(Close-SharedSapLease $pendingLease){$pendingLease.Process.Dispose();$pendingLease=$null;$leaseCleanupBlocked=$false}
     elseif($pendingLease.Process.HasExited){$pendingLease.Process.Dispose();$pendingLease=$null;$leaseCleanupBlocked=$true}
    }
    $state=if($otaNoBusiness){'READY'}elseif($leaseCleanupBlocked -or $null -ne $pendingLease -or -not (Test-SharedSapBrokerIdle)){'SAP_BLOCKED'}else{Get-SapReadiness}
    # A failed server-side reservation or keep-alive must not be hidden by
    # cached GUI properties on the next heartbeat. New probes may still run.
    $probeState=$state
    if($state -eq 'WAITING_LOGIN'){$script:sapVerificationWait=$false}
    if($state -eq 'READY' -and $script:sapVerificationWait){$state='SAP_BLOCKED'}
    $ping=Heartbeat $state
   }
   if((Test-Path -LiteralPath (Join-Path $agentRuntimeRoot 'pause-agent.flag')) -or (Test-OtaReplacementStop)){break}
   if(-not $otaNoBusiness -and $handoff -cne 'RECOVERY_PENDING'){
   $loginCommand=$ping.PSObject.Properties['hasSapLoginCommand']
   if($state -eq 'WAITING_LOGIN' -and $loginCommand -and $loginCommand.Value -is [bool] -and $loginCommand.Value -and
      $null -ne $profile -and $null -ne (Get-RemoteSapLoginConfig)){
    try {
     if(Invoke-RemoteSapLoginJob){$state=Get-SapReadiness;$probeState=$state;$script:sapVerificationWait=$false;$ping=Heartbeat $state}
    } catch {Write-Warning 'Remote SAP login result could not be exchanged; no automatic login retry.'}
   }
   if(Test-OtaReplacementStop){break}
   $nextKind=if($ping.PSObject.Properties['nextKind']){[string]$ping.nextKind}else{''}
   if($nextKind -ceq 'COST_TB_EXTRACT' -and $ping.PSObject.Properties['nextTbCompanyCode']){
    $nextTbCompany=[string]$ping.nextTbCompanyCode
   }
   if($nextKind -ceq 'COST_TB_EXTRACT' -and $ping.PSObject.Properties['nextTbIsRevision'] -and $ping.nextTbIsRevision -is [bool]){
    $nextTbRevisionKnown=$true
    $nextTbIsRevision=$ping.nextTbIsRevision
   }
   $tbManagedClaim=$nextKind -ceq 'COST_TB_EXTRACT' -and $nextTbRevisionKnown -and -not $nextTbIsRevision -and (($tbManaged7000 -and $nextTbCompany -ceq '7000') -or ($tbManaged2000 -and $nextTbCompany -ceq '2000'))
   $stayEnabled=$uri.AbsoluteUri -ceq 'https://sigactiva.vercel.app/' -and $TokenFile -and -not $PreviewBypassFile -and $requiresSap -and (Test-StayOnlinePreference $agentRuntimeRoot)
   if($stayEnabled -ne $stayWasEnabled){$stayLastAttempt=$stayClock.Elapsed.TotalSeconds;$stayWasEnabled=$stayEnabled}
   if(-not $stayEnabled){$script:stayOnlineState='OFF'}
   elseif($probeState -ne 'READY'){$script:stayOnlineState='WAITING_SAP'}
   elseif($script:stayOnlineState -eq 'OFF' -or ($script:stayOnlineState -eq 'WAITING_SAP' -and -not $script:sapVerificationWait)){$script:stayOnlineState='WAITING'}

   if($leaseCleanupBlocked -or $null -ne $pendingLease -or -not (Test-SharedSapBrokerIdle)){
    # No new SAP acquisition. Pending/ambiguous sessions require review.
   }elseif($script:settlementQueued -and $probeState -eq 'READY'){
    $opened=$false
    # Only Settlement can acquire an isolated SAP session before claiming.
    # If no verified primary is available, leave the job queued.
    try {& (Join-Path $agentRuntimeRoot 'Run-SettlementActual.ps1') -BaseUrl $uri -TokenFile $TokenFile -Config $SettlementConfigPath -WorkRoot $SettlementWorkRoot}
    finally {
     $afterSettlement=Get-SapReadiness
     if($afterSettlement -eq 'WAITING_LOGIN'){$script:sapVerificationWait=$false}
     $null=Heartbeat $(if($afterSettlement -eq 'READY' -and $script:sapVerificationWait){'SAP_BLOCKED'}else{$afterSettlement})
    }
   }elseif($tbCompactCapable -and $nextKind -ceq 'COST_TB_EXTRACT' -and $nextTbIsRevision -and $nextTbCompany -cin @('2000','7000')){
    # Oldest eligible job is an existing workbook revision, not SAP extraction.
    $poll=Send-Request @{action='poll';revisionOnly=$true;expectedKind=$nextKind;expectedTbCompanyCode=$nextTbCompany;expectedTbIsRevision=$true;actualCompanyCodes=$actualCompanyCodes}
    $job=$poll.job
   }elseif($probeState -eq 'READY' -and $nextKind -cin @('HPP_EXTRACT','COST_TB_EXTRACT')){
    $opened=$false
    if($nextKind -ceq 'COST_TB_EXTRACT' -and -not $tbManagedClaim){
     if(-not (Test-LegacyTbReady)){$state='SAP_BLOCKED'}else{$state='READY'}
    }elseif($tbManagedClaim -or ($null -ne $hpp -and $hpp.Value.mode -eq 'LocalAdapter')){
     try{
      $sharedPython=Get-SharedSapPython
      $sharedLease=Start-SharedSapLease -PythonExe $sharedPython -ProfilePath (Resolve-Path -LiteralPath $SapProfilePath).Path -BrokerPath (Join-Path $PSScriptRoot 'settlement\shared_sap_lease.py')
      if(Test-SharedSapLease $sharedLease){
       $state='READY';$script:sapVerificationWait=$false
       foreach($name in @('SIG_ACTIVA_SAP_SESSION_ID','SIG_ACTIVA_SAP_PROFILE')){
        $priorSharedEnv[$name]=[Environment]::GetEnvironmentVariable($name,'Process')
       }
       $env:SIG_ACTIVA_SAP_SESSION_ID=$sharedLease.SessionId
       $env:SIG_ACTIVA_SAP_PROFILE=(Resolve-Path -LiteralPath $SapProfilePath).Path
      }else{$state='SAP_BLOCKED';$script:sapVerificationWait=$true;Write-AgentWarning ('SAP reservation waiting: '+$sharedLease.FailureCode)}
     }catch{$state='SAP_BLOCKED'}
    }
    if($state -eq 'READY'){
     $pollRequest=@{action='poll';expectedKind=$nextKind;actualCompanyCodes=$actualCompanyCodes}
     if($nextKind -ceq 'COST_TB_EXTRACT' -and $nextTbCompany -cin @('2000','7000')){$pollRequest.expectedTbCompanyCode=$nextTbCompany}
     if($nextKind -ceq 'COST_TB_EXTRACT' -and $nextTbRevisionKnown){$pollRequest.expectedTbIsRevision=$nextTbIsRevision}
     $poll=Send-Request $pollRequest
     $job=$poll.job
    }else{$null=Heartbeat $state}
   }elseif($stayEnabled -and $probeState -eq 'READY' -and
      $ping.PSObject.Properties['hasQueued'] -and $ping.hasQueued -is [bool] -and -not $ping.hasQueued -and
      -not $nextKind -and ($stayClock.Elapsed.TotalSeconds-$stayLastAttempt) -ge 300 -and
      -not (Test-Path -LiteralPath (Join-Path $agentRuntimeRoot 'pause-agent.flag')) -and -not (Test-OtaReplacementStop)){
    # Restore the existing five-minute Stay Online preference, within the
    # worker loop and same mutex. No extra scheduler, no job, no posting.
    $stayLastAttempt=$stayClock.Elapsed.TotalSeconds
    $script:stayOnlineState='CHECKING'
    $state='SAP_BLOCKED'
    try{
     $sharedPython=Get-SharedSapPython
     $sharedLease=Start-SharedSapLease -PythonExe $sharedPython -ProfilePath (Resolve-Path -LiteralPath $SapProfilePath).Path -BrokerPath (Join-Path $PSScriptRoot 'settlement\shared_sap_lease.py') -StayOnlineRoot $agentRuntimeRoot
     # Success requires a complete pulse AND confirmed release; finalized below.
     if(-not $sharedLease.PulseSucceeded){
      if($sharedLease.FailureCode -eq 'SAP_STAY_DISABLED'){$script:stayOnlineState='OFF'}
      else{$script:sapVerificationWait=$true;$script:stayOnlineState='WAITING_SAP'}
     }
    }catch{$script:sapVerificationWait=$true;$script:stayOnlineState='WAITING_SAP'}
   }elseif($tbCompactCapable -and $null -ne $ping.PSObject.Properties['hasRevision'] -and $ping.hasRevision -eq $true){
    $poll=Send-Request @{action='poll';revisionOnly=$true;actualCompanyCodes=$actualCompanyCodes}
    $job=$poll.job
   }elseif($state -eq 'WAITING_LOGIN' -and ($ping.hasQueued -eq $true -or $script:settlementQueued) -and $requiresSap -and $null -ne $profile -and $profile.openOnDemand -and -not $opened){
    $opened=$true
    $state=Get-SapReadiness -Open
    $null=Heartbeat $state
   }
   if($null -ne $job){
    if([string]$job.id -notmatch '^[a-f0-9-]{36}$'){throw 'Invalid job ID'}
    $jobDir=Join-Path $workRoot ([string]$job.id)
    $null=New-Item -Path $jobDir -ItemType Directory -Force
    $requestPath=Join-Path $jobDir 'request.json'
    $resultPath=Join-Path $jobDir 'result.json'
    $result=$null
    $null=Heartbeat 'RUNNING'
    try{
     $entry=$catalog.handlers.PSObject.Properties[[string]$job.kind]
     if($job.kind -ceq 'COST_TB_EXTRACT'){
      if(-not $tbCapable){throw 'INVALID_OUTPUT'}
      $tb=$job.parameters
      $plan=$tb.PSObject.Properties['compactPlan']
      $revision=if($null -ne $plan){$plan.Value.PSObject.Properties['workbookRevision']}else{$null}
      if($null -eq $revision){
       if($tbManagedClaim){
        if([string]$tb.companyCode -cne $nextTbCompany -or -not (Test-SharedSapLease $sharedLease)){$state='SAP_BLOCKED';throw 'SAP_DEFER'}
       }elseif($null -ne $sharedLease -or -not (Test-LegacyTbReady)){
        $state='SAP_BLOCKED';throw 'SAP_DEFER'
       }
      }
      if($tbCompanyCodes -cnotcontains [string]$tb.companyCode -or [int]$tb.fiscalYear -ne 2026 -or [int]$tb.fiscalPeriod -ne 11){throw 'INVALID_OUTPUT'}
      $tbScope=@{companyCode=[string]$tb.companyCode;fiscalYear=[int]$tb.fiscalYear;fiscalPeriod=[int]$tb.fiscalPeriod}
      $out=Join-Path $jobDir 'workbook.xlsx'
      if($null -ne $revision){
       $from=$revision.Value
       if([string]$from.baseId -cnotmatch '^[a-f0-9-]{36}$' -or [string]$from.sourceSha256 -cnotmatch '^[a-f0-9]{64}$' -or [string]$from.sourceMode -cne 'SAP_LIVE'){throw 'INVALID_OUTPUT'}
       $asset=Send-Request @{action='revisionSource';kind=$job.kind;jobId=$job.id;lease=$job.lease}
       $sourceUrl=[Uri]$asset.sourceUrl
       $sourcePath="/storage/v1/object/sign/cost-tb-workbooks-production/$($tbScope.companyCode)/$($tbScope.fiscalYear)/$($tbScope.fiscalPeriod)/$($from.baseId)/$($from.sourceSha256).xlsx"
       if($sourceUrl.Scheme -cne 'https' -or $sourceUrl.Authority -cne 'qkduwopjxagzcdvzsddf.supabase.co' -or $sourceUrl.UserInfo -or $sourceUrl.Fragment -or $sourceUrl.AbsolutePath -cne $sourcePath -or -not $sourceUrl.Query.StartsWith('?token=')){throw 'INVALID_OUTPUT'}
       $null=Invoke-WebRequest -Method Get -Uri $sourceUrl -OutFile $out -TimeoutSec 90 -MaximumRedirection 0 -UseBasicParsing
       if((Get-FileHash -LiteralPath $out -Algorithm SHA256).Hash.ToLowerInvariant() -cne [string]$from.sourceSha256){throw 'INVALID_OUTPUT'}
      }else{
      $tba=(Resolve-Path -LiteralPath ([string]$tbConfig.adapterPath)).Path
      $tbScope | ConvertTo-Json -Compress | Set-Content -LiteralPath $requestPath -Encoding UTF8
      $tbArgs=@('-NoProfile','-NonInteractive','-File',('"'+$tba+'"'),'-RequestPath',('"'+$requestPath+'"'),'-WorkbookPath',('"'+$out+'"'),'-SapProfilePath',('"'+(Resolve-Path -LiteralPath $SapProfilePath).Path+'"'))
      $exe=if($PSVersionTable.PSEdition -eq 'Core'){'pwsh.exe'}else{'powershell.exe'}
      if($tbManagedClaim){
       $tbArgs=@('-NoProfile','-NonInteractive','-File',('"'+$managedTb+'"'),'-RequestPath',('"'+$requestPath+'"'),'-WorkbookPath',('"'+$out+'"'),'-SapProfilePath',('"'+(Resolve-Path -LiteralPath $SapProfilePath).Path+'"'),'-OriginalAdapterPath',('"'+$tba+'"'))
       $priorTbParallel=$env:SIG_ACTIVA_TB_PARALLEL_PYTHON
       try{
        $env:SIG_ACTIVA_TB_PARALLEL_PYTHON=$sharedPython
        $tbProcess=Start-Process -FilePath (Join-Path $PSHOME $exe) -ArgumentList $tbArgs -PassThru -WindowStyle Hidden
       }finally{$env:SIG_ACTIVA_TB_PARALLEL_PYTHON=$priorTbParallel}
      }else{
       $tbProcess=Start-Process -FilePath (Join-Path $PSHOME $exe) -ArgumentList $tbArgs -PassThru -WindowStyle Hidden
      }
      try{
       $deadline=[Diagnostics.Stopwatch]::StartNew()
       while(-not $tbProcess.WaitForExit(12000)){
        if($deadline.Elapsed.TotalMinutes -ge 23){throw 'SCRIPT_TIMEOUT'}
        try{$null=Heartbeat 'RUNNING'}catch{Write-Status 'DISCONNECTED'}
       }
       if($tbManagedClaim -and $tbProcess.ExitCode -eq 75){$state='SAP_BLOCKED';throw 'SAP_DEFER'}
       if($tbProcess.ExitCode -ne 0){throw 'SCRIPT_FAILED'}
      } finally {
       if(-not $tbProcess.HasExited){try{$tbProcess.Kill($true);$null=$tbProcess.WaitForExit(10000)}catch{}}
       $tbProcess.Dispose()
      }
      }
      if($null -ne $plan){
       if(-not $tbCompactCapable -or -not (Test-Path -LiteralPath $out -PathType Leaf)){throw 'INVALID_OUTPUT'}
       $masterPath=Join-Path $jobDir 'compact-master.json'
       @{desktopMaster=$plan.Value} | ConvertTo-Json -Depth 30 -Compress | Set-Content -LiteralPath $masterPath -Encoding UTF8
       $engineArgs=@(('"' + $engineEntry + '"'),('"' + $masterPath + '"'),('"' + $jobDir + '"'),('"' + $out + '"'))
       $engineProcess=Start-Process -FilePath $node -ArgumentList $engineArgs -WindowStyle Hidden -PassThru
       try{
        $engineDeadline=[Diagnostics.Stopwatch]::StartNew()
        while(-not $engineProcess.WaitForExit(12000)){
         if($engineDeadline.Elapsed.TotalMinutes -ge 2){throw 'SCRIPT_TIMEOUT'}
         try{$null=Heartbeat 'RUNNING'}catch{Write-Status 'DISCONNECTED'}
        }
        if($engineProcess.ExitCode -ne 0){throw 'INVALID_OUTPUT'}
       } finally {
        if(-not $engineProcess.HasExited){try{$engineProcess.Kill()}catch{}}
        $engineProcess.Dispose()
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
        if($null -ne $revision){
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
          $expected="/storage/v1/object/upload/sign/cost-tb-workbooks-production/$($tbScope.companyCode)/$($tbScope.fiscalYear)/$($tbScope.fiscalPeriod)/$($job.id)/$digestToStore.xlsx"
          if($upload.Scheme -cne 'https' -or $upload.Authority -cne 'qkduwopjxagzcdvzsddf.supabase.co' -or $upload.UserInfo -or $upload.Fragment -or $upload.AbsolutePath -cne $expected -or -not $upload.Query.StartsWith('?token=')){throw 'Invalid workbook target.'}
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
      if(-not (Test-SharedSapLease $sharedLease)){$state='SAP_BLOCKED';throw 'SAP_DEFER'}
      $AdapterPath=Join-Path $PSScriptRoot 'hpp\HppManagedScript.ps1'
      $params | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath $requestPath -Encoding UTF8
      if(Test-Path -LiteralPath $resultPath){Remove-Item -LiteralPath $resultPath -Force}
      $argList=@('-NoProfile','-NonInteractive','-File',('"'+$AdapterPath+'"'),'-RequestPath',('"'+$requestPath+'"'),'-ResultPath',('"'+$resultPath+'"'),'-RuntimeRoot',('"'+$agentRuntimeRoot+'"'),'-PythonExe',('"'+$sharedPython+'"'))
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
        try{$null=Heartbeat 'RUNNING'}catch{Write-Status 'DISCONNECTED'}
       }
       if($p.ExitCode -eq 75){$state='SAP_BLOCKED';throw 'SAP_DEFER'}
       if($p.ExitCode -ne 0){throw 'SCRIPT_FAILED'}
      }finally{
       if(-not $p.HasExited){try{$p.Kill($true);$null=$p.WaitForExit(10000)}catch{}}
       $p.Dispose()
      }
      if(-not (Test-Path -LiteralPath $resultPath) -or (Get-Item -LiteralPath $resultPath).Length -gt 3MB){throw 'INVALID_OUTPUT'}
      $result=Get-Content -LiteralPath $resultPath -Raw | ConvertFrom-Json
      if($result.mode -ne 'SAP_SCRIPT' -or $result.year -ne $params.year -or $result.period -ne $params.period){throw 'INVALID_OUTPUT'}
     }else{throw 'INVALID_OUTPUT'}
     }
    }catch{
     $result=$null
     if($_.Exception.Message -eq 'SAP_DEFER'){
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
       if($result.ContainsKey('workbookSha256')){$complete.workbookSha256=$result.workbookSha256}
       $ack=Send-Result $complete
      }else{
       $ack=Send-Result @{action='complete';kind=$job.kind;jobId=$job.id;lease=$job.lease;scope=$result.scope;mode=$result.mode;sha256=$result.sha256;workbook=$result.workbook}
      }
     }else{
      $ack=Send-Result @{action='complete';kind=$job.kind;jobId=$job.id;lease=$job.lease;result=$result}
     }
     Write-Host "Job $($job.id): $($ack.status)"
     # The readiness heartbeat is sent only after releasing the executor.
    }
   }
   }
  }catch{
   if($OtaStartupProbe -and -not $otaProofSent){throw}
   Write-Status 'DISCONNECTED'
   Write-Warning 'Request not confirmed. Check SIG Activa connection, token and deployment protection.'
  }finally{
   foreach($name in $priorSharedEnv.Keys){[Environment]::SetEnvironmentVariable($name,$priorSharedEnv[$name],'Process')}
   if($null -ne $sharedLease){
    if(Close-SharedSapLease $sharedLease){
     if($sharedLease.PulseSucceeded){
      $script:stayOnlineLastSuccessUtc=[DateTime]::UtcNow.ToString('o')
      $script:stayOnlineState='ACTIVE';$script:sapVerificationWait=$false
      Write-Host 'Stay Online: verified FBL3N round trip and session release.'
      try{$null=Heartbeat 'READY'}catch{Write-Status 'DISCONNECTED'}
     }elseif($script:stayOnlineState -eq 'CHECKING' -or $script:stayOnlineState -eq 'WAITING_SAP'){
      try{$null=Heartbeat 'SAP_BLOCKED'}catch{Write-Status 'DISCONNECTED'}
     }
     $sharedLease.Process.Dispose()
    }
    else{
     if($sharedLease.Process.HasExited){$sharedLease.Process.Dispose();$leaseCleanupBlocked=$true}
     else{$pendingLease=$sharedLease}
     $script:stayOnlineState=if($stayWasEnabled){'WAITING_SAP'}else{'OFF'}
     Write-AgentWarning 'SAP executor cleanup pending; no new SAP job will be claimed.'
    }
   }
   if($null -ne $job){
    try{$null=Heartbeat $(if($leaseCleanupBlocked -or $null -ne $pendingLease){'SAP_BLOCKED'}else{Get-SapReadiness})}catch{Write-Status 'DISCONNECTED'}
   }
  }
  if(-not $Once){
   for($second=0;$second -lt 15;$second++){
    if((Test-Path -LiteralPath (Join-Path $agentRuntimeRoot 'pause-agent.flag')) -or (Test-OtaReplacementStop)){break}
    Start-Sleep -Seconds 1
   }
  }
  if((Test-Path -LiteralPath (Join-Path $agentRuntimeRoot 'pause-agent.flag')) -or (Test-OtaReplacementStop)){break}
 }while(-not $Once)
}finally{
 try{if($owns){Write-Status 'STOPPED'}}finally{if($owns){$mutex.ReleaseMutex()};$mutex.Dispose();if($null -ne $otaInput){$otaInput.Dispose()}}
}
