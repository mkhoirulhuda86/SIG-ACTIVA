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
$pins=Read-OtaState (Get-OtaSafeAbsoluteFile (Join-Path $root 'ota-installer-pins.json'))
if($m.channel -cne $pins.Channel -or -not (Test-OtaChannelOrigin $pins.Channel $pins.Origin)){throw 'OTA_SEED_SCOPE'}
foreach($pair in @(@('publisher.pub','SeedPublisherSha256'),@('manifest.json','SeedManifestSha256'),@('manifest.sig','SeedSignatureSha256'),@('package.zip','SeedPackageSha256'))){
 $asset=Get-OtaSafeAbsoluteFile (Join-Path $seed $pair[0])
 if((Get-FileHash -LiteralPath $asset -Algorithm SHA256).Hash -ine $pins[$pair[1]]){throw 'OTA_INSTALLER_SEED_PIN'}
}
$permanent=$false
$baseSeed=$seed
if($pins.ContainsKey('PermanentSeedAuthorizationSha256')){
 foreach($pair in @(@('permanent-authorization.json','PermanentSeedAuthorizationSha256'),@('permanent-authorization.sig','PermanentSeedAuthorizationSignatureSha256'))){
  $asset=Get-OtaSafeAbsoluteFile (Join-Path $baseSeed $pair[0])
  if((Get-FileHash -LiteralPath $asset).Hash -ine $pins[$pair[1]]){throw 'PERMANENT_SEED_PIN'}
 }
 . (Join-Path $root 'Get-InstallerBootstrapSeed.ps1')
 $seed=Get-InstallerBootstrapSeed -Root $root -Pins $pins -BaseDirectory $baseSeed
 $permanent=$seed -ieq $baseSeed
 $m=Read-OtaState (Get-OtaSafeAbsoluteFile (Join-Path $seed 'manifest.json'))
}
$rsa=[Security.Cryptography.RSA]::Create()
try{
 $rsa.ImportFromPem([IO.File]::ReadAllText($pub))
 $fingerprint=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($rsa.ExportSubjectPublicKeyInfo())).ToLowerInvariant()
}finally{$rsa.Dispose()}
$pwsh=Get-OtaSafeAbsoluteFile (Join-Path $PSHOME 'pwsh.exe')
$parent=(Split-Path -Parent $root)
$runtimeStatus=Join-Path $parent $(if($pins.Channel -ceq 'production'){'DesktopAgent\status.json'}else{'DesktopAgentOtaStagingStatus\status.json'})
# Worker creates this status document on first start. Pairing must not create a fake status.
if(-not (Test-Path -LiteralPath (Split-Path -Parent $runtimeStatus) -PathType Container)){ $null=New-Item -Path (Split-Path -Parent $runtimeStatus) -ItemType Directory }
$privateStatus=Join-Path (Split-Path -Parent $runtimeStatus) 'status.json'
if($pins.NodeRelative -cnotmatch '^[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)*/node\.exe$' -or $pins.NodeRelative.Split('/') -contains '..'){throw 'OTA_NODE_PATH'}
$node=Get-OtaSafeAbsoluteFile (Join-Path $root $pins.NodeRelative)
$preview=@{}
$oidc=Join-Path $root 'ota-preview-oidc.local'
if($pins.Channel -ceq 'staging' -and (Test-Path -LiteralPath $oidc -PathType Leaf)){$preview.PreviewOidcFile=Get-OtaSafeAbsoluteFile $oidc}
$keyPrefix=if($pins.Channel -ceq 'production'){'ota-prod-'}else{'ota-staging-'}
$enrollment=& (Join-Path $ota 'New-DesktopAgentOtaEnrollment.ps1') -Channel $pins.Channel -Origin $pins.Origin -DeviceId $DeviceId -RuntimeRoot $root -RuntimeStatusPath $privateStatus -StateParent $parent -PowerShell $pwsh -PowerShellSha256 (Get-FileHash -Algorithm SHA256 -LiteralPath $pwsh).Hash.ToLowerInvariant() -Catalog (Join-Path $root 'catalog.production.json') -PairingTokenFile (Join-Path $root 'device-token.dpapi') -SapProfile (Join-Path $root 'sap-profile.production.json') -PublisherPublicKeyPath $pub -SignerKeyId ($keyPrefix+$fingerprint.Substring(0,24)) -SeedReleaseId ([guid]$m.releaseId) -Node $node -NodeSha256 $pins.NodeSha256 -OneShotProcessSha256 $pins.OneShotProcessSha256 -OneShotDriverSha256 $pins.OneShotDriverSha256 -DeltaPlanScriptSha256 $pins.DeltaPlanScriptSha256 @preview
Write-OtaState $pendingMarker @{profilePath=$enrollment.ProfilePath;deviceId=$DeviceId.ToString()}
$installed=& (Join-Path $ota 'Install-DesktopAgentOta.ps1') -LocalProfilePath $enrollment.ProfilePath -SignedSeedDirectory $seed -PublisherPublicKeyPath $pub -NodeExe $node -NodeEntrypoint (Join-Path $ota 'Start-DesktopAgentOta.mjs') -PrepareOnly -PermanentInstallerSeed:$permanent
if($installed.Status -ne 'VERIFIED_SEED_PREPARED'){throw 'OTA_BOOTSTRAP_NOT_CONFIRMED'}
Write-OtaState $activeMarker @{profilePath=$enrollment.ProfilePath}
[IO.File]::Delete($pendingMarker)
return 'ACTIVE'
