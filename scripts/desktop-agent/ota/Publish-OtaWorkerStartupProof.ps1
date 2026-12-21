function Publish-OtaWorkerStartupProof {
 param([bool]$Enabled,[bool]$OwnsWorkerMutex,[object]$AcceptedHeartbeat,[string]$State,[string]$ContactUtc,
       [Parameter(Mandatory)][IO.TextReader]$InputPipe,[Parameter(Mandatory)][IO.TextWriter]$OutputPipe,[hashtable]$BootIdentity)
 if(-not $Enabled){return $false}
 if(-not $OwnsWorkerMutex -or $null -eq $AcceptedHeartbeat -or $AcceptedHeartbeat.ok -ne $true -or ($State -cnotin 'READY','WAITING_LOGIN','OTA_IDLE' -or ($State -ceq 'OTA_IDLE' -and $AcceptedHeartbeat.otaIdle -ne $true))){return $false}
 $fresh=[DateTimeOffset]::MinValue
 if(-not [DateTimeOffset]::TryParse($ContactUtc,[ref]$fresh) -or
    ([DateTimeOffset]::UtcNow-$fresh).TotalSeconds -gt 5 -or $fresh -gt [DateTimeOffset]::UtcNow.AddSeconds(1)){throw 'OTA_WORKER_CONTACT_STALE'}
 $ch=[char[]]::new(1); $sb=[Text.StringBuilder]::new(256)
 $sw=[Diagnostics.Stopwatch]::StartNew()
 & {
   do {
     $remain=1000-[int]$sw.ElapsedMilliseconds
     if($remain -le 0){throw 'OTA_WORKER_CHALLENGE_TIMEOUT'}
     $task=$InputPipe.ReadAsync($ch,0,1)
     if(-not $task.Wait($remain)){throw 'OTA_WORKER_CHALLENGE_TIMEOUT'}
     if($task.GetAwaiter().GetResult() -ne 1){throw 'OTA_WORKER_CHALLENGE_EOF'}
     if($ch[0] -eq [char]10){break}
     if($sb.Length -ge 512){throw 'OTA_WORKER_CHALLENGE_SIZE'}
     [void]$sb.Append($ch[0])
   }while($true)
 }
 $x=ConvertFrom-Json $sb.ToString().TrimEnd([char]13) -AsHashtable -Depth 3
 if($x.Count -ne 4 -or $x.nonce -cnotmatch '^[a-f0-9]{64}$' -or $x.digest -cnotmatch '^[a-f0-9]{64}$' -or
    $x.bootId -cnotmatch '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$' -or $x.bootId -eq [guid]::Empty.ToString() -or
    ($x.seq -isnot [long] -and $x.seq -isnot [int]) -or $x.seq -lt 1 -or $x.seq -gt 9007199254740991L){throw 'OTA_WORKER_CHALLENGE_BAD'}
 $wire=[ordered]@{pid=$PID;bootId=$x.bootId;seq=$x.seq;digest=$x.digest;nonce=$x.nonce;contactUtc=$fresh.ToUniversalTime().ToString('o');state=$State}
 if($null -ne $BootIdentity){$BootIdentity.bootId=$x.bootId;$BootIdentity.seq=$x.seq;$BootIdentity.digest=$x.digest}
 $OutputPipe.WriteLine((ConvertTo-Json -InputObject $wire -Compress))
 $OutputPipe.Flush()
 return $true
}