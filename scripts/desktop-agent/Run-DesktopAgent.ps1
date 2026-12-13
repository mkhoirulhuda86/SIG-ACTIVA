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
$tbCompanyCodes=@()
if($null -ne $tbEntry){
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
   & $adapterPath.FullName -CheckConfiguration -PilotCompanyCode 7000 | Out-Null
   $tbCompanyCodes=@('7000')
   $companyConfig=$tbConfig.PSObject.Properties['companyCodes']
   if($null -ne $companyConfig -and $companyConfig.Value -ccontains '2000'){
    try {& $adapterPath.FullName -CheckConfiguration -PilotCompanyCode 2000 | Out-Null; $tbCompanyCodes+='2000'}
    catch {Write-Warning 'TB 2000 adapter not ready; TB 7000 remains available.'}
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
# Optional evidence adapter: local-only installation, immutable file hashes, no commands from the server.
$documentCapability=$false
$documentEntry=$catalog.handlers.PSObject.Properties['COST_TB_DOCUMENT_EVIDENCE']
if($null -ne $documentEntry){
 try{
  $ev=$documentEntry.Value
  if($uri.AbsoluteUri -cne 'https://sigactiva.vercel.app/' -or $PreviewBypassFile -or -not $TokenFile -or -not $SapProfilePath -or $ev.mode -cne 'SAP_LIVE'){throw 'EVIDENCE_SCOPE'}
  $evidenceDir=Join-Path $PSScriptRoot 'document-evidence'
  foreach($name in @('collect.py','normal_save.py','Export-DocumentEvidence.vbs')){
   $file=Get-Item -LiteralPath (Join-Path $evidenceDir $name)
   $pin=$ev.hashes.PSObject.Properties[$name]
   if($null -eq $pin -or [string]$pin.Value -cnotmatch '^[a-f0-9]{64}$' -or $file.PSIsContainer -or
     ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
     (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne [string]$pin.Value){throw 'EVIDENCE_HASH'}
  }
  if(-not [IO.Path]::IsPathFullyQualified([string]$ev.pythonPath)){throw 'EVIDENCE_PYTHON'}
  $evidencePython=(Resolve-Path -LiteralPath ([string]$ev.pythonPath)).Path
  if([IO.Path]::GetFileName($evidencePython) -ine 'python.exe' -or -not (Test-Path -LiteralPath $evidencePython -PathType Leaf)){throw 'EVIDENCE_PYTHON'}
  $documentCapability=$true
 }catch{Write-Warning 'Bukti jurnal belum siap; modul lain tetap tersedia.'}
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
if($PreviewBypassFile){
 # Optional Vercel protection bypass, provided by authorized deployment owner.
 # Local DPAPI-encrypted SecureString file, never Git or command line secret.
 $bypass=Reveal (Get-Content -LiteralPath $PreviewBypassFile | ConvertTo-SecureString)
 $headers['x-vercel-protection-bypass']=$bypass
}
function Send-Request($payload){
 $payload.protocol=1
 if($documentCapability){$payload.documentEvidenceCapable=$true}
 $payload.tbCompactCapable=$tbCompactCapable
 $payload.tbArchiveCapable=$tbCompactCapable
 $payload.tbRevisionCapable=$tbCompactCapable
 if($tbCapable){$payload.tbCapable=$true;$payload.tbCompanyCode='7000';$payload.tbCompanyCodes=@($tbCompanyCodes)}
 $json=ConvertTo-Json -InputObject $payload -Depth 15 -Compress
 Invoke-RestMethod -Method Post -Uri $endpoint -Headers $headers -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($json)) -TimeoutSec 15 -MaximumRedirection 0
}
function Send-Result($payload){
 for($i=0;$i -lt 3;$i++){
  try{return Send-Request $payload}
  catch{if($i -eq 2){throw};Start-Sleep -Seconds (2+3*$i)}
 }
}

$workRoot=Join-Path $env:LOCALAPPDATA 'SIGActiva\DesktopAgent'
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
$requiresSap=$documentCapability -or $tbCapable -or $settlementOn -or ($null -ne $hpp -and $hpp.Value.mode -eq 'LocalAdapter')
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
function Close-SigSavedEvidenceWorkbook([string]$target){

$ErrorActionPreference='Stop'
$target=[IO.Path]::GetFullPath($target)
if (-not ('SigEvidenceExcel' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class SigEvidenceExcel {
    private delegate bool EnumProc(IntPtr window, IntPtr state);
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumProc visit, IntPtr state);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr parent, EnumProc visit, IntPtr state);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern int GetClassName(IntPtr window, StringBuilder name, int size);
    [DllImport("oleacc.dll")] private static extern int AccessibleObjectFromWindow(IntPtr window, uint id, ref Guid iid,
      [MarshalAs(UnmanagedType.Interface)] out object model);
    private static string WindowClass(IntPtr window) {
        var name = new StringBuilder(128);
        GetClassName(window, name, name.Capacity);
        return name.ToString();
    }
    public static IntPtr[] Documents() {
        var list = new List<IntPtr>();
        EnumWindows((window, state) => {
            if (WindowClass(window) == "XLMAIN") EnumChildWindows(window, (child, ignored) => {
                if (WindowClass(child) == "EXCEL7") list.Add(child);
                return true;
            }, IntPtr.Zero);
            return true;
        }, IntPtr.Zero);
        return list.ToArray();
    }
    public static object Model(IntPtr window) {
        if (WindowClass(window) != "EXCEL7") return null;
        var iid = new Guid("00020400-0000-0000-C000-000000000046");
        object model;
        return AccessibleObjectFromWindow(window, unchecked((uint)-16), ref iid, out model) == 0 ? model : null;
    }
}
'@
}
$inaccessible=$false
for ($attempt=0; $attempt -lt 3; $attempt++) {
    $inaccessible=$false
    try { $active=[Runtime.InteropServices.Marshal]::GetActiveObject('Excel.Application') } catch { $active=$null }
    $sources= @()
    if ($active) { $sources+=@($active) }
    foreach ($window in [SigEvidenceExcel]::Documents()) {
        try {
            $model=[SigEvidenceExcel]::Model($window)
            if ($model) { $sources+=@($model.Application) } else { $inaccessible=$true }
        } catch { $inaccessible=$true }
    }
    foreach ($excel in $sources) {
        try {
            $books=$excel.Workbooks
            for ($i=1; $i -le $books.Count; $i++) {
                $book=$books.Item($i)
                $path=[string]$book.FullName
                if (-not [IO.Path]::IsPathRooted($path)) { continue }
                if (-not [string]::Equals([IO.Path]::GetFullPath($path),$target,[StringComparison]::OrdinalIgnoreCase)) { continue }
                if (-not $book.Saved) { return 4 }
                $book.Close($false)
                for ($j=1; $j -le $books.Count; $j++) {
                    $current=[string]$books.Item($j).FullName
                    if ([string]::Equals($current,$target,[StringComparison]::OrdinalIgnoreCase)) { return 5 }
                }
                return 0
            }
        } catch { $inaccessible=$true }
    }
    if ($attempt -lt 2) { Start-Sleep -Milliseconds 350 }
}
if ($inaccessible) { return 5 }
return 3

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
    $jobDir=Join-Path $workRoot ([string]$job.id)
    $null=New-Item -Path $jobDir -ItemType Directory -Force
    $requestPath=Join-Path $jobDir 'request.json'
    $resultPath=Join-Path $jobDir 'result.json'
    $result=$null
    $null=Heartbeat 'RUNNING'
    try{
     $entry=$catalog.handlers.PSObject.Properties[[string]$job.kind]
     if($job.kind -ceq 'COST_TB_DOCUMENT_EVIDENCE'){
      if(-not $documentCapability){throw 'INVALID_OUTPUT'}
      $state=Get-SapReadiness
      if($state -ne 'READY'){throw 'SAP_DEFER'}
      if(Test-Path -LiteralPath $requestPath -PathType Leaf){throw 'INVALID_OUTPUT'}
      $job.parameters | ConvertTo-Json -Depth 12 -Compress | Set-Content -LiteralPath $requestPath -Encoding UTF8
      $env:TB_TEST_SID=$profile.system
      $env:TB_TEST_CLIENT=$profile.client
      $env:TB_TEST_USER=$profile.sapUser
      $argsEvidence=@('-B',('"'+(Join-Path $evidenceDir 'collect.py')+'"'),'--request',('"'+$requestPath+'"'),'--result',('"'+$resultPath+'"'))
      try{$cp=Start-Process -FilePath $evidencePython -ArgumentList $argsEvidence -PassThru -WindowStyle Hidden}
      finally{
       Remove-Item Env:TB_TEST_SID,Env:TB_TEST_CLIENT,Env:TB_TEST_USER -ErrorAction SilentlyContinue
      }
      $watch=[Diagnostics.Stopwatch]::StartNew()
      try{
       while(-not $cp.WaitForExit(12000)){
        if($watch.Elapsed.TotalMinutes -ge 28){throw 'SCRIPT_TIMEOUT'}
        try{$null=Heartbeat 'RUNNING'}catch{Write-Status 'DISCONNECTED'}
       }
       if($cp.ExitCode -ne 0){throw 'SCRIPT_FAILED'}
      }finally{if(-not $cp.HasExited){try{$cp.Kill()}catch{}};$cp.Dispose()}
      if(-not (Test-Path -LiteralPath $resultPath -PathType Leaf) -or (Get-Item -LiteralPath $resultPath).Length -gt 256KB){throw 'INVALID_OUTPUT'}
      $result=Get-Content -LiteralPath $resultPath -Raw -Encoding UTF8 | ConvertFrom-Json
      if($result.format -cne 'SIG_FBL3N_JOURNAL_V1'){throw 'INVALID_OUTPUT'}
      # This is a fresh per-job directory; never enumerate or close user workbooks by name alone.
      $cleanupPath=Join-Path $jobDir 'excel-cleanup.log'
      foreach($xml in (Get-ChildItem -LiteralPath $jobDir -File -Filter 'SIG-FBL3N-*.XML' -ErrorAction SilentlyContinue)){
       if($xml.Name -cnotmatch '^SIG-FBL3N-\d{6,10}-\d{6}-[0-9a-f]{12}\.XML$' -or
          ($xml.Attributes -band [IO.FileAttributes]::ReparsePoint)){continue}
       try{$closed=Close-SigSavedEvidenceWorkbook $xml.FullName}catch{$closed=5}
       $label=switch($closed){0{'CLOSED'} 3{'NOT_OPEN'} 4{'UNSAVED_LEFT_OPEN'} default{'UNVERIFIED'}}
       try {Add-Content -LiteralPath $cleanupPath -Value ($xml.Name+' '+$label) -Encoding UTF8} catch {}
      }
     }elseif($job.kind -ceq 'COST_TB_EXTRACT'){
      if(-not $tbCapable){throw 'INVALID_OUTPUT'}
      $tb=$job.parameters
      $plan=$tb.PSObject.Properties['compactPlan']
      $revision=if($null -ne $plan){$plan.Value.PSObject.Properties['workbookRevision']}else{$null}
      if($null -eq $revision){
       $state=Get-SapReadiness
       if($state -ne 'READY'){throw 'SAP_DEFER'}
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
      $tbProcess=Start-Process -FilePath (Join-Path $PSHOME $exe) -ArgumentList $tbArgs -PassThru -WindowStyle Hidden
      try{
       $deadline=[Diagnostics.Stopwatch]::StartNew()
       while(-not $tbProcess.WaitForExit(12000)){
        if($deadline.Elapsed.TotalMinutes -ge 23){throw 'SCRIPT_TIMEOUT'}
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
