param([string]$Source)
$ErrorActionPreference='Stop'
. $Source
function Check([bool]$ok,[string]$label){if(-not $ok){throw $label}}
$base=Join-Path ([IO.Path]::GetTempPath()) ('sigactiva-pause-fixture-'+[guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($base)
$stop=Initialize-OtaPrivateStopDirectory $base
$permissions=Get-Acl -LiteralPath $stop
Check $permissions.AreAccessRulesProtected 'stop directory must not inherit a shared ACL'
$run=Join-Path $base 'runtime'
[void][IO.Directory]::CreateDirectory($run)
$pause=Join-Path $run 'pause-agent.flag'
[IO.File]::WriteAllText($pause,'operator-pause-fixture')
$nonce=[guid]::NewGuid().ToString('N')
$request=Join-Path $stop ($nonce+'.stop')
$childCode='param($p,$n); $t=[Diagnostics.Stopwatch]::StartNew(); while($t.Elapsed.TotalSeconds -lt 8){if([IO.File]::Exists($p) -and [IO.File]::ReadAllText($p) -ceq $n){exit 0}; Start-Sleep -Milliseconds 50}; exit 19'
$childFile=Join-Path $base 'fixture-worker.ps1'
[IO.File]::WriteAllText($childFile,$childCode)
$info=[Diagnostics.ProcessStartInfo]::new((Join-Path $PSHOME 'pwsh.exe'))
$info.UseShellExecute=$false;$info.CreateNoWindow=$true
foreach($arg in @('-NoLogo','-NoProfile','-NonInteractive','-File',$childFile,$request,$nonce)){[void]$info.ArgumentList.Add($arg)}
$worker=[Diagnostics.Process]::Start($info)
$record=[pscustomobject]@{Process=$worker;RunnerRoot=$run;OtaStopRoot=$base;OtaStopRequestPath=$request;OtaStopNonce=$nonce}
$before=(Get-FileHash -LiteralPath $pause -Algorithm SHA256).Hash
$ok=Request-OtaWindowsWorkerStop -Worker $record -WaitSeconds 6
Check ($ok -is [bool] -and $ok) 'synthetic replacement did not stop cooperatively'
Check ((Get-FileHash -LiteralPath $pause -Algorithm SHA256).Hash -ceq $before) 'manual pause changed'
'PASS: synthetic replacement stops while manual Pause remains byte-identical.'
