#Requires -Version 7.2
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'NativeLauncher.ps1')
. (Join-Path $PSScriptRoot 'Invoke-DesktopAgentOtaHeartbeat.ps1')
function Assert($Condition,[string]$Message){if(-not $Condition){throw $Message}}
$temp=Join-Path ([IO.Path]::GetTempPath()) ('ota-receipt-'+[guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($temp)
$path=Join-Path $temp 'supervisor-journal.json'
$before=@{startId=[guid]::NewGuid().ToString();sequence=1;version='1.0.0';packageSha256=('a'*64)}
$next=@{targetId=[guid]::NewGuid().ToString();generation=[guid]::NewGuid().ToString();attempt=1;sequence=2;version='2.0.0';packageSha256=('b'*64)}
$after=@{startId=[guid]::NewGuid().ToString();sequence=2;version='2.0.0';packageSha256=('b'*64);healthy=$true}
$j=@{phase='RESULT';before=$before;prepared=$next;restartNonce=('c'*64);result=@{status='HEALTHY';observed=$after;proof=('x'*86)}}
$state=@{current=@{}+$after;calls=0;ack='UNAVAILABLE';wire=$null}
$ctx=@{Profile=@{Root=$temp;InstallId=[guid]::NewGuid().ToString('N')};
 Observe={param($c) $state.current};
 Send={param($route,$wire) $state.calls++;$state.wire=$wire;@{status=$state.ack}}}
function Save-Record{[IO.File]::WriteAllText($path,(ConvertTo-Json $j -Depth 8 -Compress))}
try{
 foreach($phase in 'ARM_REQUESTED','ARMED'){
  $j.phase=$phase; Save-Record
  Assert (Resume-DesktopAgentOtaReceipt $ctx) 'Uncertain attempt should stay blocked'
  Assert ($state.calls -eq 0 -and [IO.File]::Exists($path)) 'No side effects without a receipt'
 }
 $j.phase='RESULT'; Save-Record
 $state.current.sequence=3
 Assert (Resume-DesktopAgentOtaReceipt $ctx) 'Mismatched active version should stay blocked'
 Assert ($state.calls -eq 0 -and [IO.File]::Exists($path)) 'Active version mismatch must not transmit finish'
 $state.current.sequence=2
 Assert (Resume-DesktopAgentOtaReceipt $ctx) 'First finish attempt should remain recoverable'
 Assert ($state.calls -eq 1 -and [IO.File]::Exists($path)) 'Network/rejection must retain receipt'
 $state.ack='SUCCEEDED'
 Assert (Resume-DesktopAgentOtaReceipt $ctx) 'Confirmed replay should complete the same attempt'
 Assert ($state.calls -eq 2 -and -not [IO.File]::Exists($path)) 'Only exact terminal ack clears journal'
 Assert ($state.wire.action -ceq 'finish' -and $state.wire.startId -ceq $after.startId) 'Recovery must use original proof identity'
 $rollback=@{}+$before
 $rollback.startId=[guid]::NewGuid().ToString()
 $rollback.healthy=$true
 $j.result=@{status='ROLLED_BACK';observed=$rollback;proof=('y'*86)}
 $state.current=@{}+$rollback
 $state.ack='ROLLED_BACK'
 Save-Record
 Assert (Resume-DesktopAgentOtaReceipt $ctx) 'Verified rollback receipt should complete'
 Assert ($state.calls -eq 3 -and -not [IO.File]::Exists($path)) 'Rollback receipt was not finalized'
 Assert ($state.wire.outcome -ceq 'ROLLED_BACK' -and $state.wire.startId -ceq $rollback.startId) 'Rollback must keep its original signed boot'
 'OTA receipt recovery fixture passed'
}finally{
 if([IO.File]::Exists($path)){[IO.File]::Delete($path)}
 [IO.Directory]::Delete($temp)
}
