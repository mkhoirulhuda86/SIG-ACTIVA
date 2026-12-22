[CmdletBinding()]
param([Parameter(Mandatory)][string]$LocalProfilePath,[Parameter(Mandatory)][string]$SignedSeedDirectory,
      [Parameter(Mandatory)][string]$PublisherPublicKeyPath,[Parameter(Mandatory)][string]$NodeExe,
      [Parameter(Mandatory)][string]$NodeEntrypoint,[string]$LegacyStartupShortcut,[switch]$PrepareOnly,[switch]$PermanentInstallerSeed)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'Verify-DesktopAgentPackage.ps1')
. (Join-Path $PSScriptRoot 'Invoke-DesktopAgentActivation.ps1')
. (Join-Path $PSScriptRoot 'NativeLauncher.ps1')
$config=Get-Content -LiteralPath (Get-OtaSafeAbsoluteFile $LocalProfilePath) -Raw | ConvertFrom-Json -AsHashtable -DateKind String
if($config.Origin -cne $config.PinnedOrigin -or $config.ExpectedChannel -cnotin 'staging','production' -or $config.InstallId -cnotmatch '^[a-f0-9]{32}$'){throw 'OTA_INSTALL_SCOPE'}
function Find-CheckedChild([string]$Root,[string]$Leaf){
 $p=[IO.Path]::GetFullPath((Join-Path $Root $Leaf));$a=[IO.Path]::GetFullPath($Root).TrimEnd('\')+'\'
 if(-not $p.StartsWith($a,[StringComparison]::OrdinalIgnoreCase)){throw 'OTA_PATH_SCOPE'};return $p
}
foreach($p in @($NodeExe,$NodeEntrypoint,$PublisherPublicKeyPath)){[void](Get-OtaSafeAbsoluteFile $p)}
$root=[IO.Path]::GetFullPath($config.Root)
if($root -ieq [IO.Path]::GetFullPath($config.RuntimeRoot) -or $root.StartsWith([IO.Path]::GetFullPath($config.RuntimeRoot).TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'OTA_INSTALL_SCOPE'}
# Do not force terminate an existing worker. The caller must quiesce it via the existing Stop action.
$mutex=[Threading.Mutex]::new($false,'Local\SIGActiva-DesktopAgent-Worker')
try{if(-not $mutex.WaitOne(0)){throw 'LEGACY_WORKER_PRESENT'};$mutex.ReleaseMutex()}finally{$mutex.Dispose()}
$null=New-Item -Path $root -ItemType Directory -Force
Assert-OtaLocalDirectory $root
foreach($part in 'slots','inbox'){$p=Find-CheckedChild $root $part;$null=New-Item -Path $p -ItemType Directory -Force;Assert-OtaLocalDirectory $p}
$null=Initialize-OtaPrivateStopDirectory $root
$pointer=Find-CheckedChild $root 'current.json';$ack=Find-CheckedChild $root 'startup-ack.json'
if(Test-Path -LiteralPath $pointer){throw 'OTA_EXISTING_INSTALLATION_NOT_OVERWRITTEN'}
if(Test-Path -LiteralPath $ack){throw 'OTA_OLD_ACK'}
$bytes=[IO.File]::ReadAllBytes((Get-OtaSafeAbsoluteFile (Join-Path $SignedSeedDirectory 'manifest.json')))
$signature=[IO.File]::ReadAllBytes((Get-OtaSafeAbsoluteFile (Join-Path $SignedSeedDirectory 'manifest.sig')))
$zip=Get-OtaSafeAbsoluteFile (Join-Path $SignedSeedDirectory 'package.zip')
$manifest=[Text.Encoding]::UTF8.GetString($bytes) | ConvertFrom-Json -AsHashtable
if($manifest.channel -cne $config.ExpectedChannel){throw 'OTA_SEED_CHANNEL'}
$key=[Security.Cryptography.RSA]::Create()
try{
 $key.ImportFromPem([IO.File]::ReadAllText((Get-OtaSafeAbsoluteFile $PublisherPublicKeyPath)))
 if($key.KeySize -lt 3072){throw 'OTA_PUBLISHER_STRENGTH'}
 $params=$key.ExportParameters($false)
 if([Convert]::ToBase64String($params.Modulus) -cne $config.PublisherModulus -or [Convert]::ToBase64String($params.Exponent) -cne $config.PublisherExponent){throw 'OTA_PUBLISHER_PIN'}
}finally{$key.Dispose()}
$hash=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant()
$seedArgs=@{}
if($PermanentInstallerSeed){
 if(-not $PrepareOnly){throw 'PERMANENT_SEED_FIRST_INSTALL_ONLY'}
 $pins=Read-OtaState (Get-OtaSafeAbsoluteFile (Join-Path $config.RuntimeRoot 'ota-installer-pins.json'))
 foreach($pair in @(@('permanent-authorization.json','PermanentSeedAuthorizationSha256'),@('permanent-authorization.sig','PermanentSeedAuthorizationSignatureSha256'))){
  $asset=Get-OtaSafeAbsoluteFile (Join-Path $SignedSeedDirectory $pair[0])
  if((Get-Item -LiteralPath $asset).Length -gt 4096 -or (Get-FileHash -LiteralPath $asset).Hash -ine $pins[$pair[1]]){throw 'PERMANENT_SEED_PIN'}
 }
 $seedArgs.PermanentSeedAuthorizationBytes=[IO.File]::ReadAllBytes((Join-Path $SignedSeedDirectory 'permanent-authorization.json'))
 $seedArgs.PermanentSeedAuthorizationSignature=[IO.File]::ReadAllBytes((Join-Path $SignedSeedDirectory 'permanent-authorization.sig'))
}
$seed=Test-DesktopAgentOtaPackage @seedArgs -ManifestBytes $bytes -SignatureBytes $signature -LocalTrustedKeyModulusBase64 $config.PublisherModulus -LocalTrustedKeyExponentBase64 $config.PublisherExponent -ExpectedReleaseId ([guid]$manifest.releaseId) -ExpectedSequence ([long]$manifest.sequence) -LastInstalledSequence 0 -ExpectedVersion $manifest.version -ExpectedManifestSha256 $hash -LocalPackagePath $zip -LocalStagingRoot (Join-Path $root 'slots') -ExpectedChannel $config.ExpectedChannel
Save-OtaVerifiedManifest $root $seed.manifestSha256 $bytes $signature
Write-OtaState $pointer @{slot=[IO.Path]::GetFileName($seed.path);version=$seed.version;sequence=$seed.sequence;manifestSha256=$seed.manifestSha256;packageSha256=$seed.PackageSha256;runnerSha256=$seed.RunnerSha256}
if($PrepareOnly){
 [pscustomobject]@{Status='VERIFIED_SEED_PREPARED';Version=$seed.version}
 return
}
$launch=[Diagnostics.ProcessStartInfo]::new($NodeExe);$launch.UseShellExecute=$false;$launch.CreateNoWindow=$true
foreach($arg in @($NodeEntrypoint,'--profile',$LocalProfilePath)){[void]$launch.ArgumentList.Add($arg)}
$launched=[Diagnostics.Process]::Start($launch)
if($null -eq $launched){throw 'OTA_HOST_START_FAILED'}
$begin=[DateTimeOffset]::UtcNow;$watch=[Diagnostics.Stopwatch]::StartNew();$valid=$false
while($watch.Elapsed.TotalSeconds -lt 40 -and -not $launched.HasExited){
 if(Test-Path -LiteralPath $ack -PathType Leaf){
  try{
   $j=Get-Content -LiteralPath $ack -Raw | ConvertFrom-Json -AsHashtable -DateKind String
   if($j.installId -ceq $config.InstallId -and $j.startId -cmatch '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$' -and [DateTimeOffset]::Parse($j.checkedAt) -ge $begin.AddSeconds(-1)){$valid=$true;break}
  }catch{}
 }
 Start-Sleep -Milliseconds 500
}
if(-not $valid){throw 'OTA_BOOTSTRAP_NOT_CONFIRMED; STARTUP UNCHANGED'}
# Server boot rebind is not implemented yet. Never replace startup with a one-shot host.
[pscustomobject]@{Status='BOOTSTRAP_CONFIRMED_STARTUP_UNCHANGED';StartId=$j.startId}
