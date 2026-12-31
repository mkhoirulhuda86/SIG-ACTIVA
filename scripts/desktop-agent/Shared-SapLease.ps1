# Common reservation owner. No SAP command or job request is accepted over IPC.
function Start-SharedSapLease([string]$PythonExe,[string]$ProfilePath,[string]$BrokerPath,[string]$StayOnlineRoot) {
 foreach($path in @($PythonExe,$ProfilePath,$BrokerPath)){
  if(-not [IO.Path]::IsPathFullyQualified($path) -or -not (Test-Path -LiteralPath $path -PathType Leaf)){throw 'SAP_LEASE_CONFIGURATION'}
 }
 $si=[Diagnostics.ProcessStartInfo]::new($PythonExe)
 $si.UseShellExecute=$false
 $si.CreateNoWindow=$true
 $si.RedirectStandardInput=$true
 $si.RedirectStandardOutput=$true
 $si.RedirectStandardError=$true
 $si.StandardInputEncoding=[Text.UTF8Encoding]::new($false)
 $si.StandardOutputEncoding=[Text.UTF8Encoding]::new($false)
 foreach($arg in @('-I','-B',$BrokerPath,'--profile',$ProfilePath)){$si.ArgumentList.Add($arg)}
 if($StayOnlineRoot){
  if(-not [IO.Path]::IsPathFullyQualified($StayOnlineRoot) -or -not (Test-Path -LiteralPath $StayOnlineRoot -PathType Container)){throw 'SAP_STAY_CONFIGURATION'}
  $si.ArgumentList.Add('--stay-online-root');$si.ArgumentList.Add($StayOnlineRoot)
 }
 $process=[Diagnostics.Process]::Start($si)
 $lease=[pscustomobject]@{Process=$process;First=$process.StandardOutput.ReadLineAsync();ErrorDrain=$process.StandardError.ReadToEndAsync();Rest=$null;SessionId=$null;FailureCode='SAP_SESSION_RESERVATION_UNKNOWN';Closed=$false;Ready=$false;PulseSucceeded=$false}
 # Return the object even if handshake times out. Its owner MUST release it
 # and retain the worker mutex until the process terminates.
 try{
  if($lease.First.Wait($(if($StayOnlineRoot){75000}else{45000}))){
   $line=$lease.First.GetAwaiter().GetResult()
   $lease.Rest=$process.StandardOutput.ReadToEndAsync()
   $result=$line|ConvertFrom-Json
   if($result.PSObject.Properties['reason'] -and [string]$result.reason -cmatch '^[A-Z][A-Z0-9_]{1,75}$'){$lease.FailureCode=[string]$result.reason}
   if($StayOnlineRoot -and $result.state -ceq 'SAP_STAY_OK'){$lease.PulseSucceeded=$true;$lease.FailureCode=$null}
   if(-not $process.HasExited -and $result.state -ceq 'SAP_SESSION_READY' -and
      $result.sessionId -cmatch '^/app/con\[\d+\]/ses\[\d+\]$'){
    $lease.SessionId=[string]$result.sessionId
    $lease.Ready=$true
    $lease.FailureCode=$null
   }
  }
 }catch{}
 return $lease
}
function Close-SharedSapLease($Lease) {
 if($null -eq $Lease){return $true}
 try{
  if(-not $Lease.Closed){
   $Lease.Process.StandardInput.Close()
   $Lease.Closed=$true
  }
  if(-not $Lease.Process.WaitForExit(30000)){return $false}
  if($null -eq $Lease.Rest){
   if(-not $Lease.First.IsCompleted){return $false}
   $Lease.Rest=$Lease.Process.StandardOutput.ReadToEndAsync()
  }
  $tail=$Lease.Rest.GetAwaiter().GetResult().Trim()
  # For an unavailable lease with no created primary, no work was claimed.
  $first=$Lease.First.GetAwaiter().GetResult()
  $firstState=try{($first|ConvertFrom-Json).state}catch{''}
  $released=($tail -ceq '{"state":"SAP_SESSION_RELEASED"}') -or
     ($firstState -ceq 'SAP_SESSION_UNAVAILABLE' -and -not $tail)
  return $released
 }catch{return $false}
}
function Test-SharedSapLease($Lease) {
 return ($null -ne $Lease -and $Lease.Ready -and -not $Lease.Closed -and -not $Lease.Process.HasExited)
}

function Test-SharedSapBrokerIdle {
 $lock=[Threading.Mutex]::new($false,'Local\SIGActiva-SAP-SessionReservation')
 $held=$false
 try{
  try{$held=$lock.WaitOne(0)}catch [Threading.AbandonedMutexException]{$held=$true}
  return $held
 }finally{
  if($held){$lock.ReleaseMutex()}
  $lock.Dispose()
 }
}
