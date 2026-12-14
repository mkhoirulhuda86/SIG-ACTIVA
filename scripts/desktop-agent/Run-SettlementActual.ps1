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
if(-not [IO.Path]::IsPathFullyQualified($cfg.pythonExe) -or -not (Test-Path -LiteralPath $cfg.pythonExe -PathType Leaf)){throw 'Python runtime missing.'}
if(-not(Test-Path -LiteralPath $WorkRoot -PathType Container)){throw 'Create dedicated work directory first.'}
$profile=Get-Content -LiteralPath $cfg.sapProfile -Raw|ConvertFrom-Json
$adapter=Join-Path $PSScriptRoot 'settlement\settlement_actual_adapter.py'
$endpoint=[Uri]::new($BaseUrl,'/api/settlement-actual/agent')
function Send-Actual([hashtable]$payload) {
 $payload.protocol=1
 Invoke-RestMethod -Method Post -Uri $endpoint -Headers @{Authorization=('Bearer '+$token)} -MaximumRedirection 0 -TimeoutSec 15 -ContentType 'application/json; charset=utf-8' -Body (ConvertTo-Json -InputObject $payload -Depth 7 -Compress)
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
 $job=(Send-Actual @{action='poll';state='READY'}).job
 if($null -eq $job){
  # This branch cannot launch the actual adapter or request an SAP posting grant.
  $fiHandoff=Join-Path $PSScriptRoot 'Settlement-FiHandoff.ps1'
  if(-not (Test-Path -LiteralPath $fiHandoff -PathType Leaf)){return}
  . $fiHandoff
  $verify=(Send-Actual @{action='pollFiRecheck';state='READY'}).verifyFi
  if($null -eq $verify){return}
  if($verify.id -cnotmatch '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' -or
     $verify.fiReceipt -cnotmatch '^[a-f0-9]{64}$' -or $verify.manifest -cnotmatch '^[a-f0-9]{64}$' -or
     $verify.company -cne '2000' -or $verify.period -lt 1 -or $verify.period -gt 12 -or $verify.orderCount -lt 1){
   throw 'FI recheck scope not authorized.'
  }
  $oldWork=Join-Path $WorkRoot $verify.id
  $recheckScope=@{company=$verify.company;year=$verify.year;period=$verify.period;orders=$verify.orderCount}
  $reader=Get-SigSettlementFiReader -ScopePath (Join-Path $oldWork 'fi-scope.private.json') -JobId $verify.id -Manifest $verify.manifest -Result $recheckScope `
    -PythonExe $cfg.pythonExe -ProfilePath $cfg.sapProfile -WorkerPath (Join-Path $PSScriptRoot 'settlement\settlement_fi_job.py')
  if($reader -and $reader['provenance'] -ceq 'EXACT_KO8G_EXECUTION'){
   $evidence=& $reader['report']
   if($evidence -and $evidence.rows -is [array]){
    $null=Send-Actual @{action='fiEvidence';jobId=$verify.id;manifest=$verify.manifest;fiReceipt=$verify.fiReceipt;orderIds=$reader['orderIds'];fiEvidence=$evidence}
   }
  }
  return
 }
 if($job.id -cnotmatch '^[a-f0-9-]{36}$' -or $job.lease -cnotmatch '^[a-f0-9]{64}$' -or $job.parameters.mode -cne 'ACTUAL_RUN' -or $job.parameters.company -cne '2000'){throw 'Actual job scope not armed on this PC.'}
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
 $attemptedGrant=$false;$grantCount=$null;$grantManifest=$null
 try {
  do {
   if($proc.HasExited){break}
   if(-not $attemptedGrant){
    $ready=Join-Path $dir 'posting-ready.json'
    if(Test-Path -LiteralPath $ready) {
     $r=$null
     try{$r=Get-Content -LiteralPath $ready -Raw|ConvertFrom-Json}catch{}
     if($null -ne $r){
      if($r.id -cne $job.id -or $r.manifest -cnotmatch '^[a-f0-9]{64}$' -or $r.orderCount -lt 1){throw 'Posting evidence is not tied to the leased job.'}
      $attemptedGrant=$true
      $grantCount=[int]$r.orderCount
      $grantManifest=[string]$r.manifest
      $ack=Send-Actual @{action='authorize';jobId=$job.id;lease=$job.lease;manifest=$r.manifest;orderCount=$grantCount}
      if($ack.authorized -ne $true -or $ack.id -cne $job.id){throw 'No authorized one-time posting grant.'}
      Write-OnceJson (Join-Path $dir 'posting-permit.json') @{id=$job.id;manifest=$r.manifest;authorized=$true}
     }
    }
   }
   Start-Sleep -Milliseconds 450
  }while($timer.Elapsed.TotalSeconds -lt 1150)
 }finally{
  if(-not $proc.HasExited){$proc.Kill();$null=$proc.WaitForExit(3000)}
  $proc.Dispose()
 }
 $reportPath=Join-Path $dir 'result.json'
 $result=@{mode=$req.mode;company=$req.company;year=$req.year;period=$req.period;status='HELD';orders=$null;reason='AGENT_RESULT_MISSING'}
 if(Test-Path -LiteralPath $reportPath) {
  $o=Get-Content -LiteralPath $reportPath -Raw|ConvertFrom-Json
  if(-not $o.PSObject.Properties['reason']){$null=$result.Remove('reason')}
  foreach($k in @('mode','company','year','period','status','orders','reason','exceptionOrders')){
   if($o.PSObject.Properties[$k]){$result[$k]=$o.$k}
  }
 }
 if($attemptedGrant -and $result.status -in @('HELD','NO_ORDERS')){$result.status='ACTUAL_UNVERIFIED';$result.orders=$grantCount}
 $fiHandoffPath=Join-Path $PSScriptRoot 'Settlement-FiHandoff.ps1'
 if(Test-Path -LiteralPath $fiHandoffPath -PathType Leaf){
  . $fiHandoffPath
  $reader=$null
  try {
   if($grantManifest -and $result.status -cin @('ACTUAL_COMPLETED','ACTUAL_EXCEPTION')){
    $reader=Get-SigSettlementFiReader -ScopePath (Join-Path $dir 'fi-scope.private.json') -JobId $job.id -Manifest $grantManifest -Result $result `
      -PythonExe $cfg.pythonExe -ProfilePath $cfg.sapProfile -WorkerPath (Join-Path $PSScriptRoot 'settlement\settlement_fi_job.py')
   }
  }catch{Write-Warning 'FI scope unavailable; still saving the settlement result.'}
  $ack=Complete-SigSettlementWithOptionalFi -SendActual {param($body) Send-Actual $body} -JobId $job.id -Lease $job.lease -Result $result -Manifest $grantManifest -ExactReader $reader
 }else{
  $ack=Send-Actual @{action='complete';jobId=$job.id;lease=$job.lease;result=$result}
 }
 Write-Output ('Settlement status saved: '+$ack.status)
}finally{$token=$null;if($owns){$mutex.ReleaseMutex()};$mutex.Dispose()}
