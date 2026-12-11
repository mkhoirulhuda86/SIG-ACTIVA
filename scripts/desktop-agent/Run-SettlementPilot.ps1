[CmdletBinding()]
param(
 [Parameter(Mandatory)][string]$BaseUrl,
 [Parameter(Mandatory)][string]$TokenFile,
 [Parameter(Mandatory)][string]$Config,
 [Parameter(Mandatory)][string]$WorkRoot
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$uri=[Uri]$BaseUrl
if($uri.Scheme -ne 'https' -or $uri.Host -notmatch '^sig-activa-[a-z0-9-]+-hudas-projects-b6a5213c\.vercel\.app$' -or $uri.UserInfo -or $uri.Query -or $uri.Fragment -or $uri.AbsolutePath -ne '/'){throw 'Only SIG Activa preview is accepted.'}
if([Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0 -or -not [Environment]::UserInteractive){throw 'SAP_INTERACTIVE_WINDOWS_REQUIRED'}
foreach($path in @($TokenFile,$Config,$WorkRoot)){if(-not [IO.Path]::IsPathFullyQualified($path)){throw 'Use absolute local paths.'}}
$cfg=Get-Content -LiteralPath $Config -Raw|ConvertFrom-Json
foreach($path in @($cfg.pythonExe,$cfg.sapProfile)){if(-not [IO.Path]::IsPathFullyQualified($path) -or -not(Test-Path -LiteralPath $path -PathType Leaf)){throw 'Local runtime or profile missing.'}}
if(-not(Test-Path -LiteralPath $WorkRoot -PathType Container)){throw 'Create a dedicated pilot work directory first.'}
$profile=Get-Content -LiteralPath $cfg.sapProfile -Raw|ConvertFrom-Json
$adapter=Join-Path $PSScriptRoot 'settlement\settlement_test_adapter.py'
if(-not(Test-Path -LiteralPath $adapter -PathType Leaf)){throw 'Settlement adapter missing.'}
$secure=ConvertTo-SecureString ([IO.File]::ReadAllText($TokenFile).Trim())
$ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try{$token=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr);$secure.Dispose()}
if($token -cnotmatch '^[a-f0-9]{64}$'){throw 'Invalid pilot device token.'}
$mutex=[Threading.Mutex]::new($false,'Local\SigActiva-DesktopAgent-Worker')
$owns=$false
function Send-Pilot($payload) {
 $payload.protocol=1
 $params=@{
  Method='Post'; Uri=($uri.GetLeftPart([UriPartial]::Authority)+'/api/settlement-pilot/agent')
  Headers=@{Authorization=('Bearer '+$token)}
  ContentType='application/json; charset=utf-8'
  Body=[Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $payload -Depth 7 -Compress))
  MaximumRedirection=0;TimeoutSec=15
 }
 Invoke-RestMethod @params
}
try{
 try{$owns=$mutex.WaitOne(0)}catch [Threading.AbandonedMutexException]{$owns=$true}
 if(-not $owns){throw 'HPP or another SAP agent already owns this Windows session.'}
 $gate=$null
 try{$gate=& (Join-Path $PSScriptRoot 'Ensure-SapSession.ps1') -Connection $profile.connection -System $profile.system -Client $profile.client -SapUser $profile.sapUser -TimeoutSeconds 8}
 catch {
   $ping=Send-Pilot @{action='heartbeat'}
   if($ping.hasQueued -eq $true){Write-Output 'Job remains pending; SAP is not ready.'}
   throw
 }
 if($gate -ne 'SAP_READY'){throw 'SAP not ready.'}
 $job=(Send-Pilot @{action='poll';state='READY'}).job
 if($null -eq $job){Write-Output 'No Settlement pilot job.';return}
 if($job.id -cnotmatch '^[a-f0-9-]{36}$' -or $job.lease -cnotmatch '^[a-f0-9]{64}$' -or $job.parameters.mode -ne 'TEST_RUN'){throw 'Unexpected job. Do not run.'}
 $root=Join-Path $WorkRoot $job.id
 $reqPath=$root+'.request.json'
 $reportPath=Join-Path $root 'result.json'
 if(Test-Path -LiteralPath $root){throw 'Job directory already exists. Do not repeat.'}
 $jobRequest=@{mode='TEST_RUN';company=$job.parameters.company;year=$job.parameters.year;period=$job.parameters.period}
 $reqFile=[IO.File]::Open($reqPath,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write)
 try{$bytes=[Text.Encoding]::UTF8.GetBytes((ConvertTo-Json $jobRequest -Compress));$reqFile.Write($bytes,0,$bytes.Length)}
 finally{$reqFile.Dispose()}
 $x=[Diagnostics.ProcessStartInfo]::new($cfg.pythonExe)
 $x.UseShellExecute=$false
 $x.CreateNoWindow=$true
 foreach($arg in @('-B',$adapter,'--request',$reqPath,'--config',$Config,'--work',$root)){$x.ArgumentList.Add($arg)}
 $child=[Diagnostics.Process]::Start($x)
 try{if(-not $child.WaitForExit(1100000)){$child.Kill();$child.WaitForExit(3000)|Out-Null}}finally{$child.Dispose()}
 $raw=$null
 if(Test-Path -LiteralPath $reportPath -PathType Leaf){try{$raw=[IO.File]::ReadAllText($reportPath)|ConvertFrom-Json}catch{}}
 if($null -eq $raw){
  $result=$jobRequest.Clone();$result.status='TEST_UNVERIFIED';$result.orders=$null;$result.reason='AGENT_RESULT_MISSING'
 }else{
  $result=@{mode=$raw.mode;company=$raw.company;year=$raw.year;period=$raw.period;orders=$raw.orders;status=$raw.status}
  $reason=$raw.PSObject.Properties['reason']
  if($reason){$result.reason=$reason.Value}
 }
 $out=Send-Pilot @{action='complete';jobId=$job.id;lease=$job.lease;result=$result}
 Write-Output ('Settlement pilot report received: '+$out.status)
}finally{$token=$null;if($owns){$mutex.ReleaseMutex()};$mutex.Dispose()}
