function Receive-OtaWorkerStartupObservation {
 param($Worker,[int]$DeadlineMs=5000)
 $Child=$Worker.Process
 $Expected=@{startId=$Worker.StartId;sequence=$Worker.Sequence;packageSha256=$Worker.PackageSha256;childNonce=$Worker.ChildNonce}
 if($Child.HasExited){throw 'OTA_CHILD_UNAVAILABLE'}
 $sw=[Diagnostics.Stopwatch]::StartNew()
 $buf=[char[]]::new(1); $sb=[Text.StringBuilder]::new(256)
 do {
   $remain=$DeadlineMs-[int]$sw.ElapsedMilliseconds
   if($remain -le 0){throw 'OTA_CHILD_TIMEOUT'}
   $read=$Child.StandardOutput.ReadAsync($buf,0,1)
   if(-not $read.Wait($remain)){throw 'OTA_CHILD_TIMEOUT'}
   if($read.GetAwaiter().GetResult() -ne 1){throw 'OTA_CHILD_EOF'}
   if($buf[0] -eq [char]10){break}
   if($sb.Length -ge 2048){throw 'OTA_CHILD_PROOF_SIZE'}
   [void]$sb.Append($buf[0])
 } while($true)
 $childLine=$sb.ToString().TrimEnd([char]13)
 $p=ConvertFrom-Json $ChildLine -AsHashtable -Depth 4
 $contact=[DateTimeOffset]::MinValue
 $parsed=$false
 if($p.contactUtc -is [DateTime]){$contact=[DateTimeOffset]$p.contactUtc;$parsed=$true}
 elseif($p.contactUtc -is [DateTimeOffset]){$contact=$p.contactUtc;$parsed=$true}
 elseif($p.contactUtc -is [string]){$parsed=[DateTimeOffset]::TryParse($p.contactUtc,[ref]$contact)}
 if($p.state -cnotin 'READY','WAITING_LOGIN','OTA_IDLE' -or -not $parsed -or
 ([DateTimeOffset]::UtcNow-$contact).TotalSeconds -gt 5 -or $contact -lt [DateTimeOffset]$Child.StartTime.ToUniversalTime() -or $contact -gt [DateTimeOffset]::UtcNow.AddSeconds(1)){throw 'OTA_CHILD_STALE_HEARTBEAT'}
 if($p.pid -ne $Child.Id -or $p.bootId -cne $Expected.startId -or $p.seq -ne $Expected.sequence -or $p.digest -cne $Expected.packageSha256 -or $p.nonce -cne $Expected.childNonce -or $Child.HasExited){throw 'OTA_CHILD_MISMATCH'}

 # After proof, discard normal worker logs so the redirected pipe cannot stall it.
 $null=$Child.StandardOutput.BaseStream.CopyToAsync([IO.Stream]::Null)
 @{startId=$Worker.StartId;sequence=$Worker.Sequence;version=$Worker.Version;packageSha256=$Worker.PackageSha256;healthy=$true}
}
