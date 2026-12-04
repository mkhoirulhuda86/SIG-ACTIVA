[CmdletBinding()]
param(
 [Parameter(Mandatory)][Uri]$BaseUrl,
 [Parameter(Mandatory)][string]$StagingTokenFile,
 [string]$PreviewBypassFile
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if($BaseUrl.Scheme -ne 'https' -or $BaseUrl.AbsolutePath -ne '/' -or $BaseUrl.Query -or $BaseUrl.Fragment -or $BaseUrl.UserInfo -or $BaseUrl.Port -ne 443 -or $BaseUrl.Host -notmatch '^sig-activa-[a-z0-9-]+\.vercel\.app$'){throw 'Use the exact SIG Activa preview HTTPS origin.'}
function Read-StagingSecret([string]$p){
 $secure=Get-Content -LiteralPath $p | ConvertTo-SecureString
 $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
 try{return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)}
}
$token=Read-StagingSecret $StagingTokenFile
if($token -cnotmatch '^[a-f0-9]{64}$'){throw 'Invalid staging token'}
$headers=@{Authorization=('Bearer '+$token)}
if($PreviewBypassFile){$headers['x-vercel-protection-bypass']=Read-StagingSecret $PreviewBypassFile}
$endpoint=$BaseUrl.GetLeftPart([UriPartial]::Authority)+'/api/desktop-agent/oi-exp'
function Invoke-Pilot([hashtable]$Payload){
 $Payload.protocol=1
 $data=ConvertTo-Json -InputObject $Payload -Depth 12 -Compress
 return Invoke-RestMethod -Method Post -Uri $endpoint -Headers $headers -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($data)) -TimeoutSec 20 -MaximumRedirection 0
}
$ticket=(Invoke-Pilot @{action='poll'}).job
if($null -eq $ticket){Write-Output 'NO_QUEUED_JOB';return}
$spec=$ticket.parameters
if($ticket.kind -cne 'OI_EXP_EXTRACT' -or $ticket.source -cne 'SYNTHETIC' -or $spec.transaction -cne 'FAGLL03' -or $spec.itemMode -cne 'all' -or $spec.dates.field -cne 'posting' -or $spec.currency -cne 'IDR' -or $spec.period -cnotmatch '^20\d{2}\.(0[1-9]|1[0-2])$'){throw 'Invalid staging job'}
$companies=@($spec.companies|Sort-Object)
$accounts=@($spec.accounts)
if(($companies -join ',') -cne '2000,7000,7900' -or $accounts.Count -lt 1 -or $accounts.Count -gt 1000 -or @($accounts|Select-Object -Unique).Count -ne $accounts.Count){throw 'Invalid staging scope'}
$rows=@(for($i=0;$i -lt $accounts.Count;$i++){
 if([string]$accounts[$i] -cnotmatch '^\d{6,12}$'){throw 'Invalid G/L account'}
 $sign=if($i%2 -eq 0){1}else{-1}
 @{accountCode=[string]$accounts[$i];amount=($i+1)*100*$sign;transactions=1}
})
$ack=Invoke-Pilot @{action='complete';jobId=$ticket.id;lease=$ticket.lease;result=@{mode='SYNTHETIC';period=$spec.period;accounts=$rows}}
if($ack.status -cne 'PREVIEW'){throw 'Pilot completion unconfirmed'}
Write-Output 'PREVIEW_CONFIRMED'
