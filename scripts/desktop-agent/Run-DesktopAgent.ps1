[CmdletBinding()]
param(
 [Parameter(Mandatory=$true)][string]$BaseUrl,
 [Parameter(Mandatory=$true)][string]$CatalogPath,
 [string]$TokenFile,
 [string]$SapProfilePath,
 [string]$PreviewBypassFile,
 [string]$PreviewShareFile,
 [string]$PreviewEndsUtc,
 [string]$SettlementConfigPath,
 [string]$SettlementWorkRoot,
 [switch]$SaveToken,
 [switch]$Once
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
$uri=[Uri]$BaseUrl
if($uri.Scheme -ne 'https' -or $uri.UserInfo -or $uri.Query -or $uri.Fragment -or $uri.AbsolutePath -ne '/') { throw 'Use the exact approved HTTPS application origin, without path or query.' }
$endpoint=$uri.GetLeftPart([UriPartial]::Authority)+'/api/desktop-agent'
$catalog=Get-Content -LiteralPath $CatalogPath -Raw | ConvertFrom-Json
if($catalog.protocol -ne 1){throw 'Unsupported local catalog protocol.'}
$tbEntry=$catalog.handlers.PSObject.Properties['COST_TB_EXTRACT']
$tbCapable=$false
$tbCompactCapable=$false
$tbCompanyCode=$null
if($null -ne $tbEntry){
 $tbConfig=$tbEntry.Value
 if($tbConfig.previewOrigin -cne $uri.AbsoluteUri -or $uri.Host -ieq 'sigactiva.vercel.app' -or -not $TokenFile -or -not $SapProfilePath){
  throw 'Cost TB requires an explicit preview origin, a staging device token and a SAP profile.'
 }
 if($tbConfig.mode -cnotmatch '^(SAP_LIVE|LOCAL_FIXTURE)$'){throw 'Select a locally configured Cost TB adapter mode.'}
 if(-not [IO.Path]::IsPathFullyQualified([string]$tbConfig.adapterPath) -or [IO.Path]::GetExtension([string]$tbConfig.adapterPath) -ine '.ps1'){
  throw 'Cost TB requires a local PowerShell adapter.'
 }
 if(-not (Test-Path -LiteralPath ([string]$tbConfig.adapterPath) -PathType Leaf)){
  throw 'Configured Cost TB adapter is missing.'
 }
 if($tbConfig.mode -ceq 'SAP_LIVE'){
  $liveAdapter=Join-Path $PSScriptRoot 'Run-TbSapLiveAdapter.ps1'
  if(-not (Test-Path -LiteralPath $liveAdapter -PathType Leaf) -or
     (Resolve-Path -LiteralPath ([string]$tbConfig.adapterPath)).Path -ine (Resolve-Path -LiteralPath $liveAdapter).Path){
   throw 'SAP_LIVE must use the packaged live dispatcher, not a fixture.'
  }
  $scopeEntry=$tbConfig.PSObject.Properties['pilotCompanyCode']
  if($null -ne $scopeEntry){
   if([string]$scopeEntry.Value -cnotmatch '^(2000|7000)$'){throw 'Invalid TB pilot company.'}
   $tbCompanyCode=[string]$scopeEntry.Value
   $null=& $liveAdapter -CheckConfiguration -PilotCompanyCode $tbCompanyCode
  }else{$null=& $liveAdapter -CheckConfiguration}
 }
 $tbCapable=$true
 $compactEntry=$tbConfig.PSObject.Properties['engineEntry']
 if($null -ne $compactEntry){
   $engineEntry=[string]$compactEntry.Value
   if(-not [IO.Path]::IsPathFullyQualified($engineEntry) -or [IO.Path]::GetFileName($engineEntry) -cne 'build-cost-structure-package.mjs' -or -not (Test-Path -LiteralPath $engineEntry -PathType Leaf)){
    throw 'Compact TB requires the approved local Engine 1 entry point.'
   }
   $node=(Get-Command node.exe -CommandType Application -ErrorAction Stop).Source
   $tbCompactCapable=$true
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
$previewSession=$null
$previewDeadline=$null
if($tbCompanyCode){
 if(-not $PreviewEndsUtc -or $PreviewEndsUtc -cnotmatch '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$' -or -not $Once){
  throw 'A company-scoped preview requires one run and an explicit UTC expiry.'
 }
 $previewDeadline=[DateTimeOffset]::ParseExact($PreviewEndsUtc,'yyyy-MM-ddTHH:mm:ssZ',[Globalization.CultureInfo]::InvariantCulture,[Globalization.DateTimeStyles]::AssumeUniversal)
 if([DateTimeOffset]::UtcNow.AddMinutes(26) -ge $previewDeadline){throw 'Insufficient approved time for the preview run.'}
}
if($PreviewShareFile){
 if(-not $tbCompanyCode -or $PreviewBypassFile -or $uri.Host -cnotmatch '^sig-activa-[a-z0-9]+-hudas-projects-b6a5213c\.vercel\.app$'){
  throw 'Use a share file only for the exact scoped preview deployment.'
 }
 $share=Reveal (Get-Content -LiteralPath $PreviewShareFile | ConvertTo-SecureString)
 if($share -cnotmatch '^[A-Za-z0-9_-]{16,256}$'){throw 'Invalid preview share credential.'}
 $previewSession=[Microsoft.PowerShell.Commands.WebRequestSession]::new()
 $bootstrap=$uri.GetLeftPart([UriPartial]::Authority)+'/login?_vercel_share='+[Uri]::EscapeDataString($share)
 try{
  $null=Invoke-WebRequest -Uri $bootstrap -WebSession $previewSession -MaximumRedirection 0 -SkipHttpErrorCheck -TimeoutSec 10
 }catch{
  if($previewSession.Cookies.Count -eq 0){throw 'Preview access was not established.'}
 }finally{$share=$null;$bootstrap=$null}
 if($previewSession.Cookies.Count -eq 0){throw 'Preview access was not established.'}
}
if($PreviewBypassFile){
 # Optional Vercel protection bypass, provided by authorized deployment owner.
 # Local DPAPI-encrypted SecureString file, never Git or command line secret.
 $bypass=Reveal (Get-Content -LiteralPath $PreviewBypassFile | ConvertTo-SecureString)
 $headers['x-vercel-protection-bypass']=$bypass
}
function Send-Request($payload){
 if($previewDeadline -and [DateTimeOffset]::UtcNow -ge $previewDeadline){throw 'Preview access expired.'}
 $payload.protocol=1
 $payload.tbCompactCapable=$tbCompactCapable
 $payload.tbArchiveCapable=$tbCompactCapable
 $payload.tbRevisionCapable=$tbCompactCapable
 if($tbCapable){$payload.tbCapable=$true}
 if($tbCompanyCode){$payload.tbCompanyCode=$tbCompanyCode}
 $json=ConvertTo-Json -InputObject $payload -Depth 15 -Compress
 $sessionParameters=@{}
 if($previewSession){$sessionParameters.WebSession=$previewSession}
 Invoke-RestMethod -Method Post -Uri $endpoint -Headers $headers -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($json)) -TimeoutSec 15 -MaximumRedirection 0 @sessionParameters
}
function Send-Result($payload){
 for($i=0;$i -lt 3;$i++){
  try{return Send-Request $payload}
  catch{if($i -eq 2){throw};Start-Sleep -Seconds (2+3*$i)}
 }
}

$workRoot=Join-Path $env:LOCALAPPDATA 'SIGActiva\DesktopAgent'
if($tbCompanyCode){$workRoot=Join-Path $env:LOCALAPPDATA 'SIGActiva\TB-Live-Staging'}
$null=New-Item -Path $workRoot -ItemType Directory -Force
$statusPath=Join-Path $workRoot 'status.json'
$mutex=[Threading.Mutex]::new($false,'Local\SIGActiva-DesktopAgent-Worker')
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
 $reply=Send-Request @{action='heartbeat';state=$state}
 if($reply.ok -ne $true){throw 'HEARTBEAT_REJECTED'}
 if($tbCompanyCode){
  $scopeReply=$reply.PSObject.Properties['tbCompanyCode']
  if($null -eq $scopeReply -or [string]$scopeReply.Value -cne $tbCompanyCode){
   throw 'Staging does not advertise scoped TB polling. No job was claimed.'
  }
 }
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
   }elseif($tbCompactCapable -and $null -ne $ping.PSObject.Properties['hasRevision'] -and $ping.hasRevision -eq $true){
    $poll=Send-Request @{action='poll';revisionOnly=$true}
    $job=$poll.job
   }elseif($state -eq 'WAITING_LOGIN' -and ($ping.hasQueued -eq $true -or $script:settlementQueued) -and $requiresSap -and $null -ne $profile -and $profile.openOnDemand -and -not $opened){
    $opened=$true
    $state=Get-SapReadiness -Open
    $null=Heartbeat $state
   }
   if($null -ne $job){
    if([string]$job.id -notmatch '^[a-f0-9-]{36}$'){throw 'Invalid job ID'}
    if($tbCompanyCode -and $job.kind -cne 'COST_TB_EXTRACT'){throw 'Unexpected job class from scoped staging.'}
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
      if($tbCompanyCode -and [string]$tb.companyCode -cne $tbCompanyCode){throw 'INVALID_OUTPUT'}
      $plan=$tb.PSObject.Properties['compactPlan']
      $revision=if($null -ne $plan){$plan.Value.PSObject.Properties['workbookRevision']}else{$null}
      if($null -eq $revision){
       $state=Get-SapReadiness
       if($state -ne 'READY'){throw 'SAP_DEFER'}
      }
      if([string]$tb.companyCode -cnotmatch '^(2000|7000)$' -or [int]$tb.fiscalYear -lt 2000 -or [int]$tb.fiscalYear -gt 2100 -or [int]$tb.fiscalPeriod -lt 1 -or [int]$tb.fiscalPeriod -gt 12){throw 'INVALID_OUTPUT'}
      $tbScope=@{companyCode=[string]$tb.companyCode;fiscalYear=[int]$tb.fiscalYear;fiscalPeriod=[int]$tb.fiscalPeriod}
      $out=Join-Path $jobDir 'workbook.xlsx'
      if($null -ne $revision){
       $from=$revision.Value
       if([string]$from.baseId -cnotmatch '^[a-f0-9-]{36}$' -or [string]$from.sourceSha256 -cnotmatch '^[a-f0-9]{64}$' -or [string]$from.sourceMode -cnotmatch '^(SAP_LIVE|LOCAL_FIXTURE)$'){throw 'INVALID_OUTPUT'}
       $asset=Send-Request @{action='revisionSource';kind=$job.kind;jobId=$job.id;lease=$job.lease}
       $sourceUrl=[Uri]$asset.sourceUrl
       $sourcePath="/storage/v1/object/sign/cost-tb-workbooks-preview/$($tbScope.companyCode)/$($tbScope.fiscalYear)/$($tbScope.fiscalPeriod)/$($from.baseId)/$($from.sourceSha256).xlsx"
       if($sourceUrl.Scheme -cne 'https' -or $sourceUrl.Authority -cne 'hrphqahroytajufkfkxg.supabase.co' -or $sourceUrl.UserInfo -or $sourceUrl.Fragment -or $sourceUrl.AbsolutePath -cne $sourcePath -or -not $sourceUrl.Query.StartsWith('?token=')){throw 'INVALID_OUTPUT'}
       $null=Invoke-WebRequest -Method Get -Uri $sourceUrl -OutFile $out -TimeoutSec 90 -MaximumRedirection 0 -UseBasicParsing
       if((Get-FileHash -LiteralPath $out -Algorithm SHA256).Hash.ToLowerInvariant() -cne [string]$from.sourceSha256){throw 'INVALID_OUTPUT'}
      }else{
      $tba=(Resolve-Path -LiteralPath ([string]$tbConfig.adapterPath)).Path
      $tbScope | ConvertTo-Json -Compress | Set-Content -LiteralPath $requestPath -Encoding UTF8
      $tbArgs=@('-NoProfile','-NonInteractive','-File',('"'+$tba+'"'),'-RequestPath',('"'+$requestPath+'"'),'-WorkbookPath',('"'+$out+'"'),'-SapProfilePath',('"'+(Resolve-Path -LiteralPath $SapProfilePath).Path+'"'))
      $exe=if($PSVersionTable.PSEdition -eq 'Core'){'pwsh.exe'}else{'powershell.exe'}
      $tbProcess=Start-Process -FilePath (Join-Path $PSHOME $exe) -ArgumentList $tbArgs -PassThru -WindowStyle Hidden
      try{
       $deadline=[Diagnostics.Stopwatch]::StartNew()
       while(-not $tbProcess.WaitForExit(12000)){
        if($deadline.Elapsed.TotalMinutes -ge 23 -or ($previewDeadline -and [DateTimeOffset]::UtcNow.AddMinutes(3) -ge $previewDeadline)){throw 'SCRIPT_TIMEOUT'}
        try{$null=Heartbeat 'RUNNING'}catch{Write-Status 'DISCONNECTED'}
       }
       if($tbProcess.ExitCode -ne 0){throw 'SCRIPT_FAILED'}
      } finally {
       if(-not $tbProcess.HasExited){try{$tbProcess.Kill()}catch{}}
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
          $expected="/storage/v1/object/upload/sign/cost-tb-workbooks-preview/$($tbScope.companyCode)/$($tbScope.fiscalYear)/$($tbScope.fiscalPeriod)/$($job.id)/$digestToStore.xlsx"
          if($upload.Scheme -cne 'https' -or $upload.Authority -cne 'hrphqahroytajufkfkxg.supabase.co' -or $upload.UserInfo -or $upload.Fragment -or $upload.AbsolutePath -cne $expected -or -not $upload.Query.StartsWith('?token=')){throw 'Invalid workbook target.'}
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
        try{$null=Heartbeat 'RUNNING'}catch{Write-Status 'DISCONNECTED'}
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
     $null=Heartbeat (Get-SapReadiness)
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
