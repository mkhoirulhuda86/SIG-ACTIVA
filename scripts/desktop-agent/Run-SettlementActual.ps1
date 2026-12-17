[CmdletBinding()]
param(
 [Parameter(Mandatory)][uri]$BaseUrl,
 [Parameter(Mandatory)][string]$TokenFile,
 [Parameter(Mandatory)][string]$Config,
 [Parameter(Mandatory)][string]$WorkRoot
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if($BaseUrl.AbsoluteUri -cne 'https://sigactiva.vercel.app/'){throw 'Exact SIG Activa production host required.'}
if([Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0 -or -not [Environment]::UserInteractive){throw 'Interactive Windows session required.'}
foreach($p in @($TokenFile,$Config,$WorkRoot)){if(-not [IO.Path]::IsPathFullyQualified($p)){throw 'Absolute local paths required.'}}
$cfg=Get-Content -LiteralPath $Config -Raw|ConvertFrom-Json
if($cfg.allowActualRun -ne $true){throw 'ACTUAL_DISABLED_ON_PC'}
# The local PC must explicitly opt into additional posting scope.
$companySetting=$cfg.PSObject.Properties['actualCompanies']
$allowedCompanies=@('2000')
if($null -ne $companySetting) {
 if($companySetting.Value -isnot [array]){throw 'Invalid Settlement company allowlist.'}
 $allowedCompanies=@($companySetting.Value)
}
if($allowedCompanies.Count -eq 0 -or @($allowedCompanies | Where-Object {$_ -isnot [string] -or $_ -cnotin @('2000','7000')}).Count -gt 0){
 throw 'Invalid Settlement company allowlist.'
}
if(-not [IO.Path]::IsPathFullyQualified($cfg.pythonExe) -or -not (Test-Path -LiteralPath $cfg.pythonExe -PathType Leaf)){throw 'Python runtime missing.'}
if(-not(Test-Path -LiteralPath $WorkRoot -PathType Container)){throw 'Create dedicated work directory first.'}
$profile=Get-Content -LiteralPath $cfg.sapProfile -Raw|ConvertFrom-Json
$adapter=Join-Path $PSScriptRoot 'settlement\settlement_actual_adapter.py'
$endpoint=[Uri]::new($BaseUrl,'/api/settlement-actual/agent')
function Send-SettlementPresence([Uri]$presenceUri,[string]$deviceToken,[string]$presenceFile) {
 $contact=$null
 try{
  $response=Invoke-RestMethod -Method Post -Uri $presenceUri -Headers @{Authorization=('Bearer '+$deviceToken)} -MaximumRedirection 0 -TimeoutSec 4 -ContentType 'application/json' -Body '{"protocol":1,"action":"heartbeat","state":"RUNNING"}'
  if($response.ok -ne $true){throw 'HEARTBEAT_REJECTED'}
  $contact=[DateTime]::UtcNow.ToString('o')
 }catch{}
 try{
  $status=Get-Content -LiteralPath $presenceFile -Raw | ConvertFrom-Json -AsHashtable
  $status['updatedUtc']=[DateTime]::UtcNow.ToString('o')
  $status['sapLoginNeeded']=$false
  if($contact){$status['state']='RUNNING';$status['lastContactUtc']=$contact}else{$status['state']='DISCONNECTED'}
  $swap=$presenceFile+'.settlement.tmp'
  [IO.File]::WriteAllText($swap,(ConvertTo-Json -InputObject $status -Compress))
  $statusBackup=$presenceFile+'.settlement.bak'
  [IO.File]::Replace($swap,$presenceFile,$statusBackup,$false)
  [IO.File]::Delete($statusBackup)
 }catch{}
}
function Send-Actual([hashtable]$payload) {
 $payload.protocol=1
 Invoke-RestMethod -Method Post -Uri $endpoint -Headers @{Authorization=('Bearer '+$token)} -MaximumRedirection 0 -TimeoutSec 15 -ContentType 'application/json; charset=utf-8' -Body (ConvertTo-Json -InputObject $payload -Depth 7 -Compress)
}
# Publish the permit only after the same-directory staging file is fully written and closed.
# The non-overwriting move preserves the one-time permit and never exposes partial JSON.
function Publish-PostingPermit([string]$path,$value) {
 $pending=$path+'.'+[Guid]::NewGuid().ToString('N')+'.tmp'
 try {
  Write-OnceJson $pending $value
  [IO.File]::Move($pending,$path)
 }finally{
  if([IO.File]::Exists($pending)){[IO.File]::Delete($pending)}
 }
}
function Write-OnceJson([string]$path,$value) {
 $file=[IO.File]::Open($path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
 try {
  $data=[Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $value -Depth 7 -Compress))
  $file.Write($data,0,$data.Length)
  $file.Flush($true)
 }finally{$file.Dispose()}
}
$secure=ConvertTo-SecureString ([IO.File]::ReadAllText($TokenFile).Trim())
$ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try{$token=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr);$secure.Dispose()}
if($token -cnotmatch '^[a-f0-9]{64}$'){throw 'Invalid production device token.'}
$mutex=[Threading.Mutex]::new($false,'Local\SIGActiva-DesktopAgent-Worker')
$owns=$false
try{
 try{$owns=$mutex.WaitOne(0)}catch [Threading.AbandonedMutexException]{$owns=$true}
 if(-not $owns){throw 'SAP worker already active.'}
 $gate=& (Join-Path $PSScriptRoot 'Ensure-SapSession.ps1') -Connection $profile.connection -System $profile.system -Client $profile.client -SapUser $profile.sapUser -TimeoutSeconds 10
 if($gate -ne 'SAP_READY'){throw 'SAP session not ready.'}
 $job=(Send-Actual @{action='poll';state='READY';actualCompanyCodes=@($allowedCompanies | Select-Object -Unique)}).job
 if($null -eq $job){return}
 if($job.id -cnotmatch '^[a-f0-9-]{36}$' -or $job.lease -cnotmatch '^[a-f0-9]{64}$' -or $job.parameters.mode -cne 'ACTUAL_RUN' -or $job.parameters.company -cnotin $allowedCompanies){throw 'Actual job scope not armed on this PC.'}
 $dir=Join-Path $WorkRoot $job.id
 if(Test-Path -LiteralPath $dir){throw 'Job already has local evidence. Do not repeat.'}
 $req=@{id=$job.id;mode='ACTUAL_RUN';company=$job.parameters.company;year=$job.parameters.year;period=$job.parameters.period}
 $reqPath=$dir+'.request.json'
 Write-OnceJson $reqPath $req
 $launch=[Diagnostics.ProcessStartInfo]::new($cfg.pythonExe)
 $launch.UseShellExecute=$false
 $launch.CreateNoWindow=$true
 foreach($arg in @('-B',$adapter,'--request',$reqPath,'--config',$Config,'--work',$dir)){$launch.ArgumentList.Add($arg)}
 $proc=[Diagnostics.Process]::Start($launch)
 $timer=[Diagnostics.Stopwatch]::StartNew()
 # Parent agent holds the shared mutex until this script returns. Standalone runs do not publish its status.
 $presenceFile=Get-Variable -Name statusPath -Scope 1 -ValueOnly -ErrorAction SilentlyContinue
 $presenceUri=[Uri]::new($BaseUrl,'/api/desktop-agent')
 $nextSettlementHeartbeat=0.0
 $attemptedGrant=$false;$grantCount=$null;$acceptedFailureManifest=$null
 try {
  do {
   if($proc.HasExited){break}
   if($presenceFile -and $timer.Elapsed.TotalSeconds -ge $nextSettlementHeartbeat){
    Send-SettlementPresence $presenceUri $token $presenceFile
    $nextSettlementHeartbeat=$timer.Elapsed.TotalSeconds+12
   }
   if(-not $attemptedGrant){
    $ready=Join-Path $dir 'posting-ready.json'
    if(Test-Path -LiteralPath $ready) {
     $r=$null
     try{$r=Get-Content -LiteralPath $ready -Raw|ConvertFrom-Json}catch{}
     if($null -ne $r){
      if($r.id -cne $job.id -or $r.manifest -cnotmatch '^[a-f0-9]{64}$' -or $r.orderCount -lt 1){throw 'Posting evidence is not tied to the leased job.'}
      $attemptedGrant=$true
      $grantCount=[int]$r.orderCount
      $ack=Send-Actual @{action='authorize';jobId=$job.id;lease=$job.lease;manifest=$r.manifest;orderCount=$grantCount}
      if($ack.authorized -ne $true -or $ack.id -cne $job.id){throw 'No authorized one-time posting grant.'}
      $cap=$ack.PSObject.Properties['preExecuteFailureReporting']
      if($null -ne $cap -and $cap.Value -is [bool] -and $cap.Value){$acceptedFailureManifest=$r.manifest}
      Publish-PostingPermit (Join-Path $dir 'posting-permit.json') @{id=$job.id;manifest=$r.manifest;authorized=$true}
     }
    }
   }
   Start-Sleep -Milliseconds 450
  }while($timer.Elapsed.TotalSeconds -lt 3850)
 }finally{
  if(-not $proc.HasExited){$proc.Kill();$null=$proc.WaitForExit(3000)}
  $proc.Dispose()
 }
 $reportPath=Join-Path $dir 'result.json'
 $result=@{mode=$req.mode;company=$req.company;year=$req.year;period=$req.period;status='HELD';orders=$null;reason='AGENT_RESULT_MISSING'}
 if(Test-Path -LiteralPath $reportPath) {
  $o=Get-Content -LiteralPath $reportPath -Raw|ConvertFrom-Json
  if(-not $o.PSObject.Properties['reason']){$null=$result.Remove('reason')}
  foreach($k in @('mode','company','year','period','status','orders','processedOrders','reason')){
   if($o.PSObject.Properties[$k]){$result[$k]=$o.$k}
  }
 }
 if($result.status -ceq 'PRE_EXECUTE_FAILED'){
  if($null -ne $acceptedFailureManifest){$result['permitManifest']=$acceptedFailureManifest}
  else{$result.status='HELD'}
 }
 if($attemptedGrant -and $result.status -in @('HELD','NO_ORDERS')){$result.status='ACTUAL_UNVERIFIED';$result.orders=$grantCount}
 $ack=Send-Actual @{action='complete';jobId=$job.id;lease=$job.lease;result=$result}
 Write-Output ('Settlement status saved: '+$ack.status)
}finally{$token=$null;if($owns){$mutex.ReleaseMutex()};$mutex.Dispose()}
