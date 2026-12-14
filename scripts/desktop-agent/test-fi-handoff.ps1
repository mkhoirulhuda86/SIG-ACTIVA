$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'Settlement-FiHandoff.ps1')
function Assert($x,$reason){if(-not $x){throw $reason}}
$script:trace=[Collections.Generic.List[object]]::new()
$receipt='a'*64;$manifest='b'*64;$job='00000000-0000-0000-0000-000000000001'
$result=@{status='ACTUAL_COMPLETED';company='2000';year=2090;period=2;orders=1}
$send={param($b) $script:trace.Add($b);if($b.action -eq 'complete'){@{status='DONE';fiReceipt=$receipt}}else{@{status='RECORDED'}}}
$reader=@{jobId=$job;manifest=$manifest;company='2000';year=2090;period=2;provenance='EXACT_KO8G_EXECUTION';orderIds=@('123');report={
 Assert ($script:trace.Count -eq 1 -and $script:trace[0].action -eq 'complete') 'Reader executed before actual completion'
 @{rows=@(@{order='123';status='FI_LINKED';documents=@(@{number='0000000001';company=$null;fiscalYear=$null;source='ACCOUNTING_DOCUMENTS'})})}
}}
$a=Complete-SigSettlementWithOptionalFi $send $job 'lease' $result $manifest
Assert ($script:trace.Count -eq 1 -and -not $script:trace[0].ContainsKey('requestFiEvidence') -and $a.status -eq 'DONE') 'Unsafe default'
$script:trace.Clear()
$a=Complete-SigSettlementWithOptionalFi $send $job 'lease' $result $manifest $reader
Assert ($script:trace.Count -eq 2 -and $script:trace[0].requestFiEvidence -eq $true -and $script:trace[1].action -eq 'fiEvidence' -and $script:trace[1].fiReceipt -ceq $receipt -and $script:trace[1].orderIds.Count -eq 1 -and $script:trace[1].orderIds[0] -ceq '123' -and -not $script:trace[1].ContainsKey('lease') -and $a.status -eq 'DONE') 'Handshake wrong'
$script:trace.Clear();$reader.report={throw 'SIMULATED_TIMEOUT'}
$a=Complete-SigSettlementWithOptionalFi $send $job 'lease' $result $manifest $reader 3>$null
Assert ($script:trace.Count -eq 1 -and $a.status -eq 'DONE' -and $result.status -eq 'ACTUAL_COMPLETED') 'Reporting failure changed posting'
$script:trace.Clear();$reader.report={throw 'MUST_NOT_CALL_IF_INVALID_ACK'}
$bad={param($b) $script:trace.Add($b); @{status='DONE';fiReceipt='invalid'}}
$a=Complete-SigSettlementWithOptionalFi $bad $job 'lease' $result $manifest $reader
Assert ($script:trace.Count -eq 1 -and $a.status -eq 'DONE') 'Invalid grant'
$script:trace.Clear();$reader.orderIds=@('123','000123')
$a=Complete-SigSettlementWithOptionalFi $send $job 'lease' $result $manifest $reader
Assert ($script:trace.Count -eq 1 -and -not $script:trace[0].ContainsKey('requestFiEvidence')) 'Mismatched order IDs grant'
$script:trace.Clear();$reader.orderIds=@([int]123)
$a=Complete-SigSettlementWithOptionalFi $send $job 'lease' $result $manifest $reader
Assert ($script:trace.Count -eq 1 -and -not $script:trace[0].ContainsKey('requestFiEvidence')) 'Non-digit-string admitted list'
'FI_HANDSHAKE_MOCK_6_OF_6_PASS'
