#Requires -Version 7.2
[CmdletBinding()]
param([Parameter(Mandatory)][guid]$DeviceId,[Parameter(Mandatory)][string]$RuntimeRoot)
$ErrorActionPreference='Stop'
$ota=Join-Path $RuntimeRoot 'ota'
. (Join-Path $ota 'NativeLauncher.ps1')
. (Join-Path $ota 'Verify-DesktopAgentPackage.ps1')
. (Join-Path $ota 'Invoke-DesktopAgentActivation.ps1')
$root=(Get-Item -LiteralPath $RuntimeRoot).FullName;Assert-OtaLocalDirectory $root
$seed=Join-Path $root 'ota-bootstrap'
if(-not (Test-Path -LiteralPath $seed -PathType Container)){return 'NOT_INCLUDED'}
Assert-OtaLocalDirectory $seed
if($DeviceId -eq [guid]::Empty -or (Test-Path -LiteralPath (Join-Path $root 'pause-agent.flag'))){throw 'OTA_PAIRING_REQUIRED'}
$activeMarker=Join-Path $root 'ota-activation.json'
if(Test-Path -LiteralPath $activeMarker){return 'ALREADY_ACTIVE'}
$pendingMarker=Join-Path $root 'ota-pending.json'
if(Test-Path -LiteralPath $pendingMarker){throw 'OTA_SETUP_PENDING'}
$pub=Get-OtaSafeAbsoluteFile (Join-Path $seed 'publisher.pub')
$mf=Get-OtaSafeAbsoluteFile (Join-Path $seed 'manifest.json')
if((Get-Item -LiteralPath $mf).Length -gt 65536){throw 'OTA_SEED_SIZE'}
$m=[IO.File]::ReadAllText($mf)|ConvertFrom-Json -AsHashtable
if($m.channel -cne 'production'){throw 'OTA_SEED_SCOPE'}
$rsa=[Security.Cryptography.RSA]::Create()
try{
 $rsa.ImportFromPem([IO.File]::ReadAllText($pub))
 $fingerprint=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($rsa.ExportSubjectPublicKeyInfo())).ToLowerInvariant()
}finally{$rsa.Dispose()}
$pwsh=Get-OtaSafeAbsoluteFile (Join-Path $PSHOME 'pwsh.exe')
$parent=(Split-Path -Parent $root)
$runtimeStatus=Join-Path $parent 'DesktopAgent\status.json'
# Worker creates this status document on first start. Pairing must not create a fake status.
if(-not (Test-Path -LiteralPath (Split-Path -Parent $runtimeStatus) -PathType Container)){ $null=New-Item -Path (Split-Path -Parent $runtimeStatus) -ItemType Directory }
$privateStatus=Join-Path (Split-Path -Parent $runtimeStatus) 'status.json'
$node=(Get-Command node.exe -CommandType Application -ErrorAction Stop).Source
$enrollment=& (Join-Path $ota 'New-DesktopAgentOtaEnrollment.ps1') -Channel production -Origin 'https://sigactiva.vercel.app' -DeviceId $DeviceId -RuntimeRoot $root -RuntimeStatusPath $privateStatus -StateParent $parent -PowerShell $pwsh -PowerShellSha256 (Get-FileHash -Algorithm SHA256 -LiteralPath $pwsh).Hash.ToLowerInvariant() -Catalog (Join-Path $root 'catalog.production.json') -PairingTokenFile (Join-Path $root 'device-token.dpapi') -SapProfile (Join-Path $root 'sap-profile.production.json') -PublisherPublicKeyPath $pub -SignerKeyId ('ota-prod-'+$fingerprint.Substring(0,24)) -SeedReleaseId ([guid]$m.releaseId)
Write-OtaState $pendingMarker @{profilePath=$enrollment.ProfilePath}
$installed=& (Join-Path $ota 'Install-DesktopAgentOta.ps1') -LocalProfilePath $enrollment.ProfilePath -SignedSeedDirectory $seed -PublisherPublicKeyPath $pub -NodeExe $node -NodeEntrypoint (Join-Path $ota 'Start-DesktopAgentOta.mjs')
if($installed.Status -ne 'BOOTSTRAP_CONFIRMED_STARTUP_UNCHANGED'){throw 'OTA_BOOTSTRAP_NOT_CONFIRMED'}
Write-OtaState $activeMarker @{profilePath=$enrollment.ProfilePath}
[IO.File]::Delete($pendingMarker)
return 'ACTIVE'
