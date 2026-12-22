#Requires -Version 7.2
[CmdletBinding()]
param([Parameter(Mandatory)][string]$RuntimeRoot)
$ErrorActionPreference='Stop'
. (Join-Path $RuntimeRoot 'ota\NativeLauncher.ps1')
. (Join-Path $RuntimeRoot 'ota\Invoke-DesktopAgentActivation.ps1')
Assert-OtaLocalDirectory $RuntimeRoot
$root=(Get-Item -LiteralPath $RuntimeRoot).FullName
$pins=Read-OtaState (Get-OtaSafeAbsoluteFile (Join-Path $root 'ota-installer-pins.json'))
if($pins.Channel -cne 'production' -or $pins.Origin -cne 'https://sigactiva.vercel.app'){throw 'OTA_INSTALLER_SCOPE'}
$tokenFile=Join-Path $root 'device-token.dpapi'
if(Test-Path -LiteralPath (Join-Path $root 'ota-activation.json')){return}
if(Test-Path -LiteralPath $tokenFile -PathType Leaf){
 $secure=(Get-Content -LiteralPath (Get-OtaSafeAbsoluteFile $tokenFile) -Raw).Trim()|ConvertTo-SecureString
}else{
 Write-Host 'Di SIG Activa, buka Admin > Desktop Agent > Perangkat & Pairing. Daftarkan PC ini.'
 $secure=Read-Host 'Tempel token perangkat baru' -AsSecureString
}
$ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try{
 $token=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
 if($token -cnotmatch '^[a-f0-9]{64}$'){throw 'Token pairing tidak valid.'}
 $response=Invoke-RestMethod -Uri ($pins.Origin+'/api/desktop-agent') -Method Post -Headers @{Authorization=('Bearer '+$token)} -ContentType 'application/json' -Body '{"protocol":1,"action":"heartbeat","state":"WAITING_LOGIN"}' -MaximumRedirection 0 -TimeoutSec 8
 $id=[guid]::Empty
 if($response.ok -ne $true -or -not [guid]::TryParse([string]$response.deviceId,[ref]$id) -or $id -eq [guid]::Empty){throw 'Pairing belum diterima server.'}
 if(-not (Test-Path -LiteralPath $tokenFile)){
  $tmp=Join-Path $root ('pairing-'+[guid]::NewGuid().ToString('N')+'.tmp')
  try{
   [IO.File]::WriteAllText($tmp,(ConvertFrom-SecureString -SecureString $secure),[Text.UTF8Encoding]::new($false))
   [IO.File]::Move($tmp,$tokenFile)
  }finally{if(Test-Path -LiteralPath $tmp){[IO.File]::Delete($tmp)}}
 }
 $result=& (Join-Path $root 'Enable-DesktopAgentOtaAfterPairing.ps1') -DeviceId $id -RuntimeRoot $root
 if($result -cne 'ACTIVE' -and $result -cne 'ALREADY_ACTIVE'){throw 'Seed OTA belum siap.'}
}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr);$secure.Dispose();$token=$null}
