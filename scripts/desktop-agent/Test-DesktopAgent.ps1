$ErrorActionPreference='Stop'
$src=[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'Run-DesktopAgent.ps1'))
$rx='(?m)^ Invoke-RestMethod -Method Post -Uri \$endpoint[^\r\n]*'
if(-not [regex]::IsMatch($src,$rx)){throw 'No transport seam'}
$src=[regex]::Replace($src,$rx,' & $global:SigTestNetwork $payload')
$anchor='function Get-SapReadiness([switch]$Open){'
if(-not $src.Contains($anchor)){throw 'No readiness seam'}
$src=$src.Replace($anchor,$anchor+[Environment]::NewLine+' return (& $global:SigTestCheck)')
$tmp=Join-Path ([IO.Path]::GetTempPath()) ('sig-agent-test-'+[Guid]::NewGuid().ToString('N'))
$null=[IO.Directory]::CreateDirectory($tmp)
$old=$env:LOCALAPPDATA
try{
 $env:LOCALAPPDATA=$tmp
 $runner=Join-Path $tmp 'runner.ps1'
 $catalog=Join-Path $tmp 'catalog.json'
 $profile=Join-Path $tmp 'profile.json'
 $token=Join-Path $tmp 'token'
 [IO.File]::WriteAllText($runner,$src)
 [IO.File]::WriteAllText($profile,'{"connection":"test","system":"TST","client":"100","sapUser":"TEST","openOnDemand":false}')
 (ConvertTo-SecureString ('a'*64) -AsPlainText -Force)|ConvertFrom-SecureString|Set-Content -LiteralPath $token -Encoding ASCII
 $fakeAdapter=Join-Path $tmp 'TestAdapter.ps1'
 $adapterSource="param([string]"+'$RequestPath'+",[string]"+'$ResultPath'+")"+[Environment]::NewLine+"Start-Sleep -Seconds 13"+[Environment]::NewLine+'[IO.File]::WriteAllText($ResultPath,''{"year":2026,"period":9,"mode":"SAP_SCRIPT","rows":[{"code":"TEST1","name":"Test","plant":"1000","cogm":"1000.125","deliveryQty":"10"}]}'')'
 [IO.File]::WriteAllText($fakeAdapter,$adapterSource)
 $global:SigTestEvents=[Collections.Generic.List[string]]::new()
 $global:SigTestCheck={
  $global:SigTestCalls++
  if($global:SigTestCase -eq 'WAIT' -or ($global:SigTestCase -eq 'DEFER' -and $global:SigTestCalls -gt 1)){return 'WAITING_LOGIN'}
  return 'READY'
 }
 $global:SigTestNetwork={param($payload)
  switch($payload.action){
   'heartbeat'{$global:SigTestEvents.Add('heartbeat:'+ $payload.state);return @{ok=$true;hasQueued=$true}}
   'poll'{$global:SigTestEvents.Add('poll');return @{job=@{id='11111111-2222-4333-8444-555555555555';kind='HPP_EXTRACT';lease=('b'*64);parameters=@{year=2026;period=9;scope=@(@{code='TEST1';name='Test';plant='1000'})}}}}
   'complete'{$expectedMode=if($global:SigTestCase -eq 'RUN'){'SAP_SCRIPT'}else{'SYNTHETIC'};if($payload.result.mode -ne $expectedMode -or @($payload.result.rows).Count -ne 1){throw 'Bad result'};$global:SigTestEvents.Add('complete');return @{status='REVIEW'}}
   'defer'{if($payload.state -ne 'WAITING_LOGIN'){throw 'Bad defer'};$global:SigTestEvents.Add('defer');return @{status='QUEUED'}}
   default{throw 'Unexpected transport call'}
  }
 }
 foreach($scenario in @('WAIT','READY','DEFER','RUN')){
  $global:SigTestCase=$scenario
  $global:SigTestCalls=0
  $global:SigTestEvents.Clear()
  $mode=if($scenario -in @('DEFER','RUN')){'LocalAdapter'}else{'Synthetic'}
  [IO.File]::WriteAllText($catalog,(ConvertTo-Json @{protocol=1;handlers=@{HPP_EXTRACT=@{mode=$mode;adapterPath=$fakeAdapter}}} -Depth 4))
  & $runner -BaseUrl 'https://agent.invalid' -CatalogPath $catalog -TokenFile $token -SapProfilePath $profile -Once
  $actual=$global:SigTestEvents -join ','
  $expected=switch($scenario){
   'WAIT'{'heartbeat:WAITING_LOGIN'}
   'READY'{'heartbeat:READY,poll,heartbeat:RUNNING,complete,heartbeat:READY'}
   'DEFER'{'heartbeat:READY,poll,heartbeat:RUNNING,defer,heartbeat:WAITING_LOGIN'}
   'RUN'{'heartbeat:READY,poll,heartbeat:RUNNING,heartbeat:RUNNING,complete,heartbeat:READY'}
  }
  if($actual -ne $expected){throw ('Scenario '+$scenario+' failed: '+$actual)}
  if((Get-Content -LiteralPath (Join-Path $tmp 'SIGActiva\DesktopAgent\status.json') -Raw|ConvertFrom-Json).state -ne 'STOPPED'){throw 'Invalid stop telemetry'}
  'PASS '+$scenario
 }
}finally{
 $env:LOCALAPPDATA=$old
 Remove-Variable -Scope Global -Name SigTestEvents,SigTestCheck,SigTestNetwork,SigTestCalls,SigTestCase -ErrorAction SilentlyContinue
 $allowed=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')+'\'
 $p=(Resolve-Path -LiteralPath $tmp).Path
 if($p.StartsWith($allowed,[StringComparison]::OrdinalIgnoreCase) -and (Split-Path $p -Leaf) -match '^sig-agent-test-[a-f0-9]{32}$'){Remove-Item -LiteralPath $p -Recurse -Force}
}
