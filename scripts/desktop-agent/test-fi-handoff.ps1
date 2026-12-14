$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'Settlement-FiHandoff.ps1')
function Assert($x,$reason){if(-not $x){throw $reason}}
$script:trace=[Collections.Generic.List[object]]::new()
$receipt='a'*64;$manifest='b'*64;$job='00000000-0000-0000-0000-000000000001'
$result=@{status='ACTUAL_COMPLETED';company='2000';year=2090;period=2;orders=1}
$send={param($b) $script:trace.Add($b);if($b.action -eq 'complete'){@{status='DONE';fiReceipt=$receipt}}else{@{status='RECORDED'}}}
$reader=@{jobId=$job;manifest=$manifest;company='2000';year=2090;period=2;provenance='EXACT_KO8G_EXECUTION';orderIds=@('123');report={
 Assert ($script:trace.Count -eq 0) 'Exact FI must be read before sending the combined report'
 @{rows=@(@{order='123';status='FI_LINKED';documents=@(@{number='0000000001';company=$null;fiscalYear=$null;source='ACCOUNTING_DOCUMENTS'})})}
}}
$a=Complete-SigSettlementWithOptionalFi $send $job 'lease' $result $manifest
Assert ($script:trace.Count -eq 1 -and -not $script:trace[0].ContainsKey('requestFiEvidence') -and $a.status -eq 'DONE') 'Unsafe default'
$script:trace.Clear()
$a=Complete-SigSettlementWithOptionalFi $send $job 'lease' $result $manifest $reader
Assert ($script:trace.Count -eq 2 -and $script:trace[0].combinedReport.fiEvidence.rows[0].documents[0].number -ceq '0000000001' -and $script:trace[0].combinedReport.orderIds[0] -ceq '123' -and $script:trace[1].action -eq 'fiEvidence' -and $a.status -eq 'DONE') 'Server backward-compatibility handshake wrong'
$script:trace.Clear();$atomic={param($b) $script:trace.Add($b);@{status='DONE'}}
$a=Complete-SigSettlementWithOptionalFi $atomic $job 'lease' $result $manifest $reader
Assert ($script:trace.Count -eq 1 -and $script:trace[0].combinedReport.fiEvidence.rows[0].documents[0].number -ceq '0000000001' -and $a.status -eq 'DONE') 'Verified FI must use one final packet'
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
'FI_HANDSHAKE_MOCK_7_OF_7_PASS'
