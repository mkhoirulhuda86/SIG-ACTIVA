# Local fixture. Reads the runner's AST; never executes the runner, SAP, or networking.
$ErrorActionPreference='Stop'
$runner=Join-Path $PSScriptRoot 'Run-SettlementActual.ps1'
$t=$null;$err=$null
$src=[IO.File]::ReadAllText($runner)
$ast=[Management.Automation.Language.Parser]::ParseInput($src,[ref]$t,[ref]$err)
if($err.Count){throw ($err|Out-String)}
$func=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Send-SettlementPresence'},$true)
if(-not $func){throw 'Missing Settlement heartbeat'}
if($src -notmatch 'TotalSeconds\+12' -or $src -notmatch 'Get-Variable -Name statusPath -Scope 1'){
 throw 'Presence cadence or parent-only guard missing'
}
. ([scriptblock]::Create($func.Extent.Text))
$fixture=Join-Path ([IO.Path]::GetTempPath()) ('sig-settlement-fixture-'+[guid]::NewGuid().ToString('n')+'.json')
$s=[pscustomobject]@{Calls=0;Invalid=$false}
function Invoke-RestMethod {
 param($Method,$Uri,$Headers,$MaximumRedirection,$TimeoutSec,$ContentType,$Body)
 $request=$Body|ConvertFrom-Json
 if($request.action -cne 'heartbeat' -or $request.state -cne 'RUNNING' -or $Uri.AbsolutePath -cne '/api/desktop-agent' -or $TimeoutSec -ne 4){$s.Invalid=$true}
 $s.Calls++
 if($s.Calls -eq 2){throw 'Synthetic network timeout'}
 @{ok=$true}
}
try {
 [IO.File]::WriteAllText($fixture,'{"state":"READY","lastContactUtc":"before","tbProductionConfigured":true}')
 $uri=[Uri]'https://sigactiva.vercel.app/api/desktop-agent'
 Send-SettlementPresence $uri 'test-only' $fixture
 $success=Get-Content -LiteralPath $fixture -Raw|ConvertFrom-Json
 Send-SettlementPresence $uri 'test-only' $fixture
 $failure=Get-Content -LiteralPath $fixture -Raw|ConvertFrom-Json
 if($s.Invalid -or $s.Calls -ne 2 -or $success.state -cne 'RUNNING' -or $success.lastContactUtc -eq 'before' -or $failure.state -cne 'DISCONNECTED' -or $failure.lastContactUtc -ne $success.lastContactUtc -or -not $failure.tbProductionConfigured){
  throw 'Heartbeat changed status incorrectly'
 }
 'SETTLEMENT_HEARTBEAT_FIXTURE_PASS'
}finally{
 foreach($p in @($fixture,$fixture+'.settlement.tmp',$fixture+'.settlement.bak')){
   if(Test-Path -LiteralPath $p){Remove-Item -LiteralPath $p -Force}
 }
}
