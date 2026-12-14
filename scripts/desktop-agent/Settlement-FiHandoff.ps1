# Load into the settlement runner. Nothing runs at import time.
function Complete-SigSettlementWithOptionalFi {
 [CmdletBinding()]
 param(
  [Parameter(Mandatory)][scriptblock]$SendActual,
  [Parameter(Mandatory)][string]$JobId,
  [Parameter(Mandatory)][string]$Lease,
  [Parameter(Mandatory)][hashtable]$Result,
  [string]$Manifest,
  [hashtable]$ExactReader
 )
 $body=@{action='complete';jobId=$JobId;lease=$Lease;result=$Result}
 # ExactReader must come from a trusted actual adapter that verified a current
 # KO8G document key, or an independent exclusive SAP-side scope snapshot.
 # Current shipping actual adapter does not emit this proof. Do not synthesize.
 $eligible=$false
 $ids=[Collections.Generic.List[string]]::new()
 $idsValid=$false
 if($ExactReader -and $ExactReader['orderIds'] -is [array] -and
    $ExactReader['orderIds'].Count -gt 0 -and $ExactReader['orderIds'].Count -eq [int]$Result.orders){
  $seen=[Collections.Generic.HashSet[string]]::new()
  $idsValid=$true
  foreach($id in $ExactReader['orderIds']){
   if($id -isnot [string] -or $id -cnotmatch '^[0-9]{1,12}$' -or
      $id -notmatch '[1-9]' -or
      -not $seen.Add($id.TrimStart('0'))){$idsValid=$false;break}
   $ids.Add($id)
  }
 }
 if($idsValid -and $ExactReader -and $Result.status -cin @('ACTUAL_COMPLETED','ACTUAL_EXCEPTION') -and
     $Manifest -cmatch '^[a-f0-9]{64}$' -and $ExactReader['jobId'] -ceq $JobId -and
     $ExactReader['manifest'] -ceq $Manifest -and $ExactReader['company'] -ceq $Result.company -and
     $ExactReader['year'] -eq $Result.year -and $ExactReader['period'] -eq $Result.period -and
     $ExactReader['provenance'] -cin @('EXACT_KO8G_EXECUTION','UNVERIFIED') -and
     $ExactReader['report'] -is [scriptblock]){
  $eligible=$true
  $body.requestFiEvidence=$true
 }
 # Prefer one final payload. A bounded, read-only reader must first verify
 # all input orders. If it cannot, preserve posting and use the same-job supplement.
 $prefetched=$null
 if($eligible -and $ExactReader['provenance'] -ceq 'EXACT_KO8G_EXECUTION'){
  try{
   $prefetched=& $ExactReader['report']
   if($prefetched -and $prefetched.rows -is [array] -and
      $prefetched.rows.Count -eq [int]$Result.orders -and
      @($prefetched.rows | Where-Object {$_.status -cnotin @('FI_LINKED','CO_ONLY')}).Count -eq 0){
    $body.combinedReport=@{manifest=$Manifest;orderIds=$ids.ToArray();fiEvidence=$prefetched}
   }
  }catch{}
 }
 # Persist the posting outcome even when the FI reader could not verify it.
 $ack=& $SendActual $body
 if(-not $eligible -or $null -eq $ack -or $ack.status -cne 'DONE'){return $ack}
 $receipt=$null
 if($ack -is [Collections.IDictionary]){$receipt=$ack['fiReceipt']}
 elseif($ack.PSObject.Properties['fiReceipt']){$receipt=$ack.fiReceipt}
 if($receipt -isnot [string] -or $receipt -cnotmatch '^[a-f0-9]{64}$'){return $ack}
 try{
  # Reader protocol contract: only external read-only process, hard own-process
  # timeout and zero queue/agent/SAP-process changes on timeout.
  $evidence=if($ExactReader['provenance'] -ceq 'EXACT_KO8G_EXECUTION'){$prefetched}else{& $ExactReader['report']}
  if($null -eq $evidence -or $evidence.rows -isnot [array] -or
     $evidence.rows.Count -gt [int]$Result.orders){return $ack}
  if($ExactReader['provenance'] -ceq 'UNVERIFIED' -and
     @($evidence.rows | Where-Object {$_.status -cne 'UNVERIFIED' -or @($_.documents).Count -ne 0}).Count -gt 0){return $ack}
  $null=& $SendActual @{protocol=1;action='fiEvidence';jobId=$JobId;manifest=$Manifest;fiReceipt=$receipt;orderIds=$ids.ToArray();fiEvidence=$evidence}
 }catch{Write-Warning 'Supplemental FI evidence unavailable; actual settlement status is unchanged.'}
 return $ack
}

function Get-SigSettlementFiReader {
 param([string]$ScopePath,[string]$JobId,[string]$Manifest,[hashtable]$Result,
       [string]$PythonExe,[string]$ProfilePath,[string]$WorkerPath,[scriptblock]$PresencePulse)
 if(-not (Test-Path -LiteralPath $ScopePath -PathType Leaf)){return}
 $s=Get-Content -LiteralPath $ScopePath -Raw | ConvertFrom-Json -AsHashtable
 if(-not $s -or $s.jobId -cne $JobId -or $s.manifest -cne $Manifest -or
    $s.company -cne $Result.company -or $s.year -ne $Result.year -or $s.period -ne $Result.period -or
    $s.provenance -cnotin @('UNVERIFIED','EXACT_KO8G_EXECUTION') -or $s.currentCo -isnot [array] -or
    $s.orderIds -isnot [array] -or $s.orderIds.Count -ne $Result.orders){return}
 $rows=@(foreach($order in $s.orderIds){@{order=$order;status='UNVERIFIED';documents=@()}})
 $report={@{rows=$rows}}.GetNewClosure()
 if($s.provenance -ceq 'EXACT_KO8G_EXECUTION' -and $s.currentCo.Count -gt 0){
  foreach($p in @($PythonExe,$ProfilePath,$WorkerPath)){
   if(-not [IO.Path]::IsPathFullyQualified($p) -or -not (Test-Path -LiteralPath $p -PathType Leaf)){return}
  }
  $report={
   $start=[Diagnostics.ProcessStartInfo]::new($PythonExe)
   $start.UseShellExecute=$false
   $start.CreateNoWindow=$true
   $start.RedirectStandardOutput=$true
   $start.RedirectStandardError=$true
   foreach($arg in @('-B',$WorkerPath,'--scope',$ScopePath,'--profile',$ProfilePath)){$start.ArgumentList.Add($arg)}
   $worker=[Diagnostics.Process]::Start($start)
   try {
    $out=$worker.StandardOutput.ReadToEndAsync()
    $null=$worker.StandardError.ReadToEndAsync()
    $clock=[Diagnostics.Stopwatch]::StartNew()
    while(-not $worker.HasExited -and $clock.ElapsedMilliseconds -lt 60000){
     if($PresencePulse -and $clock.ElapsedMilliseconds -lt 55000){try{$null=& $PresencePulse}catch{}}  # Status only; failure never blocks financial completion.
     $wait=[Math]::Min(8000,[Math]::Max(0,60000-$clock.ElapsedMilliseconds))
     if($worker.WaitForExit([int]$wait)){break}
    }
    if(-not $worker.HasExited){$worker.Kill();$null=$worker.WaitForExit(3000);return @{rows=$rows}}
    if($worker.ExitCode -ne 0){return @{rows=$rows}}
    return ($out.GetAwaiter().GetResult() | ConvertFrom-Json -AsHashtable)
   }finally{$worker.Dispose()}
  }.GetNewClosure()
 }
 @{jobId=$s.jobId;manifest=$s.manifest;company=$s.company;year=$s.year;period=$s.period
   orderIds=$s.orderIds;provenance=$s.provenance;report=$report}
}
