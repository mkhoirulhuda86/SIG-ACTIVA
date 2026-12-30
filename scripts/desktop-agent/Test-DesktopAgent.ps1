$ErrorActionPreference='Stop'
$src=[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'Run-DesktopAgent.ps1'))
$src=$src.Replace('Local\SIGActiva-DesktopAgent-Worker',('Local\SIGActiva-DesktopAgent-Test-'+[Guid]::NewGuid().ToString('N')))
$rx='(?m)^ Invoke-RestMethod -Method Post -Uri \$endpoint[^\r\n]*'
if(-not [regex]::IsMatch($src,$rx)){throw 'No transport seam'}
$src=[regex]::Replace($src,$rx,' & $global:SigTestNetwork $payload')
$anchor='function Get-SapReadiness([switch]$Open){'
if(-not $src.Contains($anchor)){throw 'No readiness seam'}
$src=$src.Replace($anchor,$anchor+[Environment]::NewLine+' return (& $global:SigTestCheck)')
$src=$src.Replace('function Get-SharedSapPython {','function Get-SharedSapPython { return ''C:\fixture\python.exe''')
# Run the existing five-minute condition immediately ONLY in the mock runner.
$src=$src.Replace('-ge 300 -and','-ge 0 -and')
$src=$src.Replace("$"+"uri.AbsoluteUri -ceq 'https://sigactiva.vercel.app/' -and "+"$"+"TokenFile -and -not "+"$"+"PreviewBypassFile -and "+"$"+"requiresSap","$"+"uri.AbsoluteUri -ceq 'https://agent.invalid/' -and "+"$"+"TokenFile -and -not "+"$"+"PreviewBypassFile -and "+"$"+"requiresSap")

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
 $null=New-Item -ItemType Directory -Path (Join-Path $tmp 'hpp')
 $fakeAdapter=Join-Path $tmp 'hpp\HppManagedScript.ps1'
 $adapterSource=@'
param([string]$RequestPath,[string]$ResultPath,[string]$RuntimeRoot,[string]$PythonExe)
if($env:SIG_FIXTURE_WORKER_CASE -eq 'DEFER'){exit 75}
if($env:SIG_ACTIVA_SAP_SESSION_ID -cne '/app/con[0]/ses[1]'){throw 'Missing reserved fixture ID'}
Start-Sleep -Seconds 13
[IO.File]::WriteAllText($ResultPath,'{"year":2026,"period":9,"mode":"SAP_SCRIPT","rows":[{"code":"TEST1","name":"Test","plant":"1000","cogm":"1000.125","deliveryQty":"10"}]}')
'@
 [IO.File]::WriteAllText($fakeAdapter,$adapterSource)
 [IO.File]::WriteAllText((Join-Path $tmp 'RemoteSapLogin.ps1'),'function Get-RemoteSapLoginConfig { return $null }')
 [IO.File]::WriteAllText((Join-Path $tmp 'StayOnlinePreference.ps1'),'function Test-StayOnlinePreference { return ($global:SigTestCase -in @(''STAY'',''STAY_FAIL'')) }')
 $leaseSource=@'
function Test-SharedSapBrokerIdle {return $true}
function Start-SharedSapLease($PythonExe,$ProfilePath,$BrokerPath,$StayOnlineRoot){
 $pulse=[bool]$StayOnlineRoot
 $global:SigTestEvents.Add($(if($pulse){'pulse'}else{'reserve'}))
 [pscustomobject]@{Ready=(-not $pulse -and $global:SigTestCase -ne 'NO_LEASE');SessionId='/app/con[0]/ses[1]';FailureCode='FIXTURE_WAIT';Process=[IO.MemoryStream]::new();PulseSucceeded=($pulse -and $global:SigTestCase -ne 'STAY_FAIL')}
}
function Test-SharedSapLease($lease){return ($null -ne $lease -and $lease.Ready)}
function Close-SharedSapLease($lease){$global:SigTestEvents.Add('release');return $true}
'@
 [IO.File]::WriteAllText((Join-Path $tmp 'Shared-SapLease.ps1'),$leaseSource)
 $global:SigTestEvents=[Collections.Generic.List[string]]::new()
 $global:SigTestCheck={
  $global:SigTestCalls++
  if($global:SigTestCase -eq 'WAIT'){return 'WAITING_LOGIN'}
  return 'READY'
 }
 $global:SigTestNetwork={param($payload)
  switch($payload.action){
   'heartbeat'{$global:SigTestEvents.Add('heartbeat:'+ $payload.state);return [pscustomobject]@{ok=$true;hasQueued=($global:SigTestCase -notin @('STAY','STAY_FAIL'));nextKind=$(if($global:SigTestCase -in @('STAY','STAY_FAIL')){''}else{'HPP_EXTRACT'})}}
   'poll'{$global:SigTestEvents.Add('poll');return @{job=@{id='11111111-2222-4333-8444-555555555555';kind='HPP_EXTRACT';lease=('b'*64);parameters=@{year=2026;period=9;scope=@(@{code='TEST1';name='Test';plant='1000'})}}}}
   'complete'{$expectedMode=if($global:SigTestCase -eq 'RUN'){'SAP_SCRIPT'}else{'SYNTHETIC'};if($payload.result.mode -ne $expectedMode -or @($payload.result.rows).Count -ne 1){throw 'Bad result'};$global:SigTestEvents.Add('complete');return @{status='REVIEW'}}
   'defer'{if($payload.state -ne 'SAP_BLOCKED'){throw 'Bad defer'};$global:SigTestEvents.Add('defer');return @{status='QUEUED'}}
   default{throw 'Unexpected transport call'}
  }
 }
 foreach($scenario in @('WAIT','READY','NO_LEASE','DEFER','RUN','STAY','STAY_FAIL')){
  $global:SigTestCase=$scenario
  $env:SIG_FIXTURE_WORKER_CASE=$scenario
  $global:SigTestCalls=0
  $global:SigTestEvents.Clear()
  $mode=if($scenario -in @('NO_LEASE','DEFER','RUN','STAY','STAY_FAIL')){'LocalAdapter'}else{'Synthetic'}
  [IO.File]::WriteAllText($catalog,(ConvertTo-Json @{protocol=1;handlers=@{HPP_EXTRACT=@{mode=$mode;adapterPath=$fakeAdapter}}} -Depth 4))
  & $runner -BaseUrl 'https://agent.invalid' -CatalogPath $catalog -TokenFile $token -SapProfilePath $profile -Once
  $actual=$global:SigTestEvents -join ','
  $expected=switch($scenario){
   'WAIT'{'heartbeat:WAITING_LOGIN'}
   'READY'{'heartbeat:READY,poll,heartbeat:RUNNING,complete,heartbeat:READY'}
   'NO_LEASE'{'heartbeat:READY,reserve,heartbeat:SAP_BLOCKED,release'}
   'DEFER'{'heartbeat:READY,reserve,poll,heartbeat:RUNNING,defer,heartbeat:SAP_BLOCKED,release,heartbeat:READY'}
   'RUN'{'heartbeat:READY,reserve,poll,heartbeat:RUNNING,heartbeat:RUNNING,complete,release,heartbeat:READY'}
   'STAY'{'heartbeat:READY,pulse,release,heartbeat:READY'}
   'STAY_FAIL'{'heartbeat:READY,pulse,release,heartbeat:SAP_BLOCKED'}
  }
  if($actual -ne $expected){throw ('Scenario '+$scenario+' failed: '+$actual)}
  if((Get-Content -LiteralPath (Join-Path $tmp 'SIGActiva\DesktopAgent\status.json') -Raw|ConvertFrom-Json).state -ne 'STOPPED'){throw 'Invalid stop telemetry'}
  'PASS '+$scenario
 }
}finally{
 $env:LOCALAPPDATA=$old
 $env:SIG_FIXTURE_WORKER_CASE=$null
 Remove-Variable -Scope Global -Name SigTestEvents,SigTestCheck,SigTestNetwork,SigTestCalls,SigTestCase -ErrorAction SilentlyContinue
 $allowed=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')+'\'
 $p=(Resolve-Path -LiteralPath $tmp).Path
 if($p.StartsWith($allowed,[StringComparison]::OrdinalIgnoreCase) -and (Split-Path $p -Leaf) -match '^sig-agent-test-[a-f0-9]{32}$'){Remove-Item -LiteralPath $p -Recurse -Force}
}
