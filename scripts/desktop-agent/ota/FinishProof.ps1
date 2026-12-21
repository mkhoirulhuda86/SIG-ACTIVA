function New-OtaFinishProof {
 [CmdletBinding()]
 param(
 [Parameter(Mandatory)][Security.Cryptography.ECDsa]$DeviceKey,
 [Parameter(Mandatory)][Diagnostics.Process]$Child,
 [Parameter(Mandatory)][hashtable]$Expected,
 [ValidateRange(100,5000)][int]$DeadlineMs=1200
 )
 $ErrorActionPreference='Stop'
 $uuid='^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
 $hash='^[a-f0-9]{64}$'
 if($Child.HasExited -or $DeviceKey.KeySize -ne 256){throw 'OTA_CHILD_UNAVAILABLE'}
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
 foreach($name in 'deviceId','targetId','generation','startId','baselineStartId'){if($Expected[$name] -cnotmatch $uuid -or $Expected[$name] -eq [guid]::Empty.ToString()){throw 'OTA_UUID'}}
 foreach($name in 'packageSha256','restartNonce','childNonce'){if($Expected[$name] -cnotmatch $hash){throw 'OTA_HASH'}}
 if($Expected.startId -ceq $Expected.baselineStartId -or $Expected.restartNonce -ceq $Expected.childNonce -or $Expected.sequence -lt 1 -or $Expected.attempt -lt 1 -or $Expected.outcome -cnotin 'SUCCEEDED','ROLLED_BACK'){throw 'OTA_EXPECTATION'}
 $contact=[DateTimeOffset]::MinValue
 $parsed=$false
 if($p.contactUtc -is [DateTime]){$contact=[DateTimeOffset]$p.contactUtc;$parsed=$true}
 elseif($p.contactUtc -is [DateTimeOffset]){$contact=$p.contactUtc;$parsed=$true}
 elseif($p.contactUtc -is [string]){$parsed=[DateTimeOffset]::TryParse($p.contactUtc,[ref]$contact)}
 if($p.state -cnotin 'READY','WAITING_LOGIN','OTA_IDLE' -or -not $parsed -or
 ([DateTimeOffset]::UtcNow-$contact).TotalSeconds -gt 5 -or $contact -lt [DateTimeOffset]$Child.StartTime.ToUniversalTime() -or $contact -gt [DateTimeOffset]::UtcNow.AddSeconds(1)){throw 'OTA_CHILD_STALE_HEARTBEAT'}
 if($p.pid -ne $Child.Id -or $p.bootId -cne $Expected.startId -or $p.seq -ne $Expected.sequence -or $p.digest -cne $Expected.packageSha256 -or $p.nonce -cne $Expected.childNonce -or $Child.HasExited){throw 'OTA_CHILD_MISMATCH'}
 # Proof has been read; drain later worker output without retaining SAP log content.
 $null=$Child.StandardOutput.BaseStream.CopyToAsync([IO.Stream]::Null)
 $data=@('sigactiva-ota-process-proof-v1',$Expected.deviceId,'finish',1,'finish',$Expected.startId,[long]$Expected.sequence,$Expected.packageSha256,$true,$Expected.targetId,$Expected.generation,[long]$Expected.attempt,$Expected.restartNonce,$Expected.outcome)
 $raw=[Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $data -Compress))
 $sig=$DeviceKey.SignData($raw,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.DSASignatureFormat]::IeeeP1363FixedFieldConcatenation)
 [Convert]::ToBase64String($sig).TrimEnd('=').Replace('+','-').Replace('/','_')
}