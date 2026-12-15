#Requires -Version 7.2
# Package as Run-DesktopAgent.ps1 for the isolated OTA test only.
# This worker does not contact generic/Desktop-Agent APIs, poll, run SAP or claim business jobs.
[CmdletBinding()]
param(
 [Parameter(Mandatory)][ValidatePattern('^https://sig-?activa-[a-z0-9-]+\.vercel\.app$')][string]$Origin,
 [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{32}$')][string]$Instance,
 [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$Challenge,
 [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$PackageSha256,
 [Parameter(Mandatory)][ValidatePattern('^[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}(?:-[A-Za-z0-9.-]{1,24})?$')][string]$Version,
 [Parameter(Mandatory)][ValidateRange(1,2147483647)][int]$Sequence,
 [Parameter(Mandatory)][ValidateRange(1,2147483647)][int]$OwnerPid
)
$ErrorActionPreference='Stop'
if(-not $IsWindows){throw 'Staging OTA canary is Windows-only.'}
function Get-PreviewMachineCredential([string]$CandidateOrigin,[string]$PinnedOrigin,[string]$Credential,[long]$UnixSeconds){
 # Vercel verifies the signature, issuer and audience; the local copy only checks time/shape.
 if($PinnedOrigin -cnotmatch '\Ahttps://sig-?activa-[a-z0-9]{9}-[a-z0-9-]+\.vercel\.app\z' -or $CandidateOrigin -cne $PinnedOrigin){
  throw 'CANARY_PINNED_PREVIEW_REQUIRED'
 }
 if($Credential.Length -gt 8192 -or $Credential -cnotmatch '\A[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\z'){
  throw 'CANARY_MACHINE_AUTH_UNAVAILABLE'
 }
 try{
  $base64=$Credential.Split('.')[1].Replace('-','+').Replace('_','/')
  $base64=$base64.PadRight($base64.Length+(4-$base64.Length%4)%4,'=')
  $data=[Convert]::FromBase64String($base64)
  if([Convert]::ToBase64String($data) -cne $base64){throw 'invalid'}
  $utf8=[Text.UTF8Encoding]::new($false,$true)
  $claims=$utf8.GetString($data)|ConvertFrom-Json -AsHashtable -Depth 8 -ErrorAction Stop
  if($claims -isnot [Collections.IDictionary] -or ($claims.exp -isnot [long] -and $claims.exp -isnot [int]) -or $claims.exp -le ($UnixSeconds+15) -or
    ($claims.Contains('nbf') -and (($claims.nbf -isnot [long] -and $claims.nbf -isnot [int]) -or $claims.nbf -gt $UnixSeconds))){throw 'invalid'}
 }catch{throw 'CANARY_MACHINE_AUTH_UNAVAILABLE'}
 return $Credential
}
$pinnedPreview=$env:SIG_OTA_PINNED_PREVIEW_ORIGIN
$machineOidc=$env:SIG_OTA_VERCEL_OIDC_TOKEN
[Environment]::SetEnvironmentVariable('SIG_OTA_VERCEL_OIDC_TOKEN',$null,[EnvironmentVariableTarget]::Process)
$null=Get-PreviewMachineCredential $Origin $pinnedPreview $machineOidc ([DateTimeOffset]::UtcNow.ToUnixTimeSeconds())
$root=Join-Path $env:LOCALAPPDATA 'SIGActiva\DesktopAgentOtaStaging'
$instanceRoot=Join-Path $root ('instances\'+$Instance)
$tokenFile=Join-Path $root 'staging-token.dpapi'
$tokenInfo=[IO.FileInfo]::new($tokenFile)
if(-not $tokenInfo.Exists -or $tokenInfo.Length -gt 16384 -or ($tokenInfo.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0){throw 'CANARY_PAIRING_PATH_INVALID'}
$proof=Join-Path $instanceRoot 'health.json'
$stop=Join-Path $instanceRoot 'stop'
$owner=[Diagnostics.Process]::GetProcessById($OwnerPid)
$sec=(Get-Content -LiteralPath $tokenFile -Raw).Trim()|ConvertTo-SecureString
$ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
try{$bearer=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)}
if($bearer -cnotmatch '^[a-f0-9]{64}$'){throw 'CANARY_INVALID_PAIRING'}
$m=[Threading.Mutex]::new($false,'Local\SIGActiva-DesktopAgent-Ota-Staging-Worker')
$own=$false
try{
 try{$own=$m.WaitOne(0)}catch [Threading.AbandonedMutexException]{$own=$true}
 if(-not $own){return}
 $startId=[guid]::ParseExact($Instance,'N').ToString()
 $body=ConvertTo-Json -Compress @{protocol=1;action='canaryHealth';startId=$startId;sequence=$Sequence;version=$Version;packageSha256=$PackageSha256;healthy=$true}
 while(-not $owner.HasExited -and -not [IO.File]::Exists($stop)){
  try{
   $edge=Get-PreviewMachineCredential $Origin $pinnedPreview $machineOidc ([DateTimeOffset]::UtcNow.ToUnixTimeSeconds())
   $post=@{Uri=($Origin+'/api/desktop-agent/ota');Method='Post';Headers=@{Authorization=('Bearer '+$bearer);'x-vercel-trusted-oidc-idp-token'=$edge};
    ContentType='application/json';Body=$body;TimeoutSec=12;MaximumRedirection=0;NoProxy=$true}
   $reply=Invoke-RestMethod @post
   if($reply.ok -ne $true){throw 'UNCONFIRMED_PREVIEW_HEARTBEAT'}
   $tmp=$proof+'.new'
   [IO.File]::WriteAllText($tmp,(ConvertTo-Json -Compress @{challenge=$Challenge;pid=$PID;startId=$startId;checkedUtc=[DateTime]::UtcNow.ToString('o')}))
   [IO.File]::Move($tmp,$proof,$true)
  }catch{[IO.File]::Delete($proof)}
  for($i=0;$i -lt 10 -and -not $owner.HasExited -and -not [IO.File]::Exists($stop);$i++){Start-Sleep -Seconds 1}
 }
}finally{
 [IO.File]::Delete($proof)
 if($own){$m.ReleaseMutex()}
 $m.Dispose();$owner.Dispose()
}
