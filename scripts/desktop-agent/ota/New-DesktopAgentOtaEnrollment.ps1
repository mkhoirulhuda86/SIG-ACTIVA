#Requires -Version 7.2
[CmdletBinding()]
param(
 [Parameter(Mandatory)][ValidateSet('staging','production')][string]$Channel,
 [Parameter(Mandatory)][string]$Origin,
 [Parameter(Mandatory)][guid]$DeviceId,
 [Parameter(Mandatory)][string]$RuntimeRoot,
 [Parameter(Mandatory)][string]$RuntimeStatusPath,
 [Parameter(Mandatory)][string]$StateParent,
 [Parameter(Mandatory)][string]$PowerShell,
 [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$PowerShellSha256,
 [Parameter(Mandatory)][string]$Catalog,
 [Parameter(Mandatory)][string]$PairingTokenFile,
 [Parameter(Mandatory)][string]$SapProfile,
 [Parameter(Mandatory)][string]$PublisherPublicKeyPath,
 [Parameter(Mandatory)][ValidatePattern('^ota-(prod|staging)-[a-f0-9]{12,64}$')][string]$SignerKeyId,
 [switch]$PilotNoBusiness,
 [string]$PreviewOidcFile,[guid]$SeedReleaseId = [guid]::Empty,
 [ValidatePattern('^[a-f0-9]{64}$')][string]$OneShotProcessSha256,
 [string]$Node,
 [ValidatePattern('^[a-f0-9]{64}$')][string]$NodeSha256,
 [ValidatePattern('^[a-f0-9]{64}$')][string]$OneShotDriverSha256,
 [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$DeltaPlanScriptSha256
)
$ErrorActionPreference='Stop'
if($PilotNoBusiness -and $Channel -cne 'production'){throw 'OTA_PILOT_SCOPE'}
. (Join-Path $PSScriptRoot 'NativeLauncher.ps1')
. (Join-Path $PSScriptRoot 'Verify-DesktopAgentPackage.ps1')
. (Join-Path $PSScriptRoot 'Invoke-DesktopAgentActivation.ps1')
Assert-OtaLocalDirectory $RuntimeRoot; Assert-OtaLocalDirectory $StateParent
$runtime=(Get-Item -LiteralPath $RuntimeRoot).FullName
$parent=(Get-Item -LiteralPath $StateParent).FullName
if($DeviceId -eq [guid]::Empty -or $parent -ieq $runtime -or $parent.StartsWith($runtime.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'OTA_ENROLLMENT_SCOPE'}
$isProd=$Channel -ceq 'production'
$helper=Get-OtaSafeAbsoluteFile (Join-Path $runtime 'ota\Assert-OtaPilotDeltaPlan.ps1')
if((Get-FileHash -LiteralPath $helper).Hash.ToLowerInvariant() -cne $DeltaPlanScriptSha256){throw 'OTA_DELTA_SCRIPT_PIN'}
if($isProd){
 if($Origin -cne 'https://sigactiva.vercel.app' -or $SignerKeyId -cnotmatch '^ota-prod-' -or $PreviewOidcFile){throw 'OTA_ORIGIN_SCOPE'}
}else{
 if($Origin -cnotmatch '^https://sig-activa-[a-z0-9]{9}-hudas-projects-b6a5213c\.vercel\.app$' -or $SignerKeyId -cnotmatch '^ota-staging-'){throw 'OTA_ORIGIN_SCOPE'}
 if($PreviewOidcFile){$PreviewOidcFile=Get-OtaSafeAbsoluteFile $PreviewOidcFile}
}
$PowerShell=Get-OtaSafeAbsoluteFile $PowerShell
if([IO.Path]::GetFileName($PowerShell) -ine 'pwsh.exe' -or (Get-FileHash -Algorithm SHA256 -LiteralPath $PowerShell).Hash -ine $PowerShellSha256){throw 'OTA_HOST_PIN'}
# Accept only a pin supplied by the trusted installer from its verified publisher manifest.
$pinCount=0
foreach($pin in 'OneShotProcessSha256','Node','NodeSha256','OneShotDriverSha256'){
 if($PSBoundParameters.ContainsKey($pin)){$pinCount++}
}
if($pinCount -ne 0 -and $pinCount -ne 4){throw 'OTA_ONESHOT_PIN_INCOMPLETE'}
if($pinCount -eq 4){
 if($OneShotProcessSha256 -cnotmatch '^[a-f0-9]{64}$'){throw 'OTA_ONESHOT_PIN_SCOPE'}
 $otaDirectory=Join-Path $runtime 'ota'
 Assert-OtaLocalDirectory $otaDirectory
 $oneShot=Get-OtaSafeAbsoluteFile (Join-Path $otaDirectory 'Invoke-DesktopAgentOtaOneShotProcess.ps1')
 if((Get-FileHash -LiteralPath $oneShot -Algorithm SHA256).Hash -ine $OneShotProcessSha256){throw 'OTA_ONESHOT_PIN_MISMATCH'}
 $Node=Get-OtaSafeAbsoluteFile $Node
 if($NodeSha256 -cnotmatch '^[a-f0-9]{64}$' -or [IO.Path]::GetFileName($Node) -ine 'node.exe' -or
    (Get-FileHash -LiteralPath $Node -Algorithm SHA256).Hash -ine $NodeSha256){throw 'OTA_NODE_PIN_MISMATCH'}
 $driver=Get-OtaSafeAbsoluteFile (Join-Path $otaDirectory 'Invoke-DesktopAgentOtaOneShot.mjs')
 if($OneShotDriverSha256 -cnotmatch '^[a-f0-9]{64}$' -or
    (Get-FileHash -LiteralPath $driver -Algorithm SHA256).Hash -ine $OneShotDriverSha256){throw 'OTA_DRIVER_PIN_MISMATCH'}
}
if(Test-Path -LiteralPath $RuntimeStatusPath -PathType Leaf){
 $status=Get-OtaSafeAbsoluteFile $RuntimeStatusPath
}else{
 if(-not [IO.Path]::IsPathFullyQualified($RuntimeStatusPath) -or [IO.Path]::GetFileName($RuntimeStatusPath) -cne 'status.json'){throw 'OTA_STATUS_PATH'}
 $statusDir=Split-Path -Parent $RuntimeStatusPath
 $expectedStatusDir=Join-Path (Split-Path -Parent $runtime) $(if($isProd){'DesktopAgent'}else{'DesktopAgentOtaStagingStatus'})
 Assert-OtaLocalDirectory $statusDir
 if((Get-Item -LiteralPath $statusDir).FullName -ine $expectedStatusDir){throw 'OTA_STATUS_PATH'}
 $status=$RuntimeStatusPath
}
$Catalog=Get-OtaSafeAbsoluteFile $Catalog;$PairingTokenFile=Get-OtaSafeAbsoluteFile $PairingTokenFile;$SapProfile=Get-OtaSafeAbsoluteFile $SapProfile
$rsa=[Security.Cryptography.RSA]::Create()
try{
 $rsa.ImportFromPem([IO.File]::ReadAllText((Get-OtaSafeAbsoluteFile $PublisherPublicKeyPath)))
 if($rsa.KeySize -lt 3072){throw 'OTA_PUBLISHER_PIN'}
 $p=$rsa.ExportParameters($false)
 $sha=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($rsa.ExportSubjectPublicKeyInfo())).ToLowerInvariant()
 $expectedId=$(if($isProd){'ota-prod-'}else{'ota-staging-'})+$sha.Substring(0,24)
 if($SignerKeyId -cne $expectedId){throw 'OTA_PUBLISHER_PIN'}
}finally{$rsa.Dispose()}
$install=[guid]::NewGuid().ToString('N')
$boot=[guid]::NewGuid().ToString()
$name='SIGActiva-OTA-'+$Channel+'-'+$install
$root=Join-Path $parent ('DesktopAgentOta-'+$Channel+'-'+$install)
if(Test-Path -LiteralPath $root){throw 'OTA_ENROLLMENT_EXISTS'}
$null=New-Item -ItemType Directory -Path $root;Assert-OtaLocalDirectory $root
$cng=[Security.Cryptography.CngKeyCreationParameters]::new()
$cng.Provider=[Security.Cryptography.CngProvider]::MicrosoftSoftwareKeyStorageProvider
$cng.KeyUsage=[Security.Cryptography.CngKeyUsages]::Signing
$cng.ExportPolicy=[Security.Cryptography.CngExportPolicies]::None
$handle=[Security.Cryptography.CngKey]::Create([Security.Cryptography.CngAlgorithm]::ECDsaP256,$name,$cng)
$complete=$false
try{
 $key=[Security.Cryptography.ECDsaCng]::new($handle)
 try{$public=$key.ExportSubjectPublicKeyInfoPem()}finally{$key.Dispose()}
 $profile=Join-Path $root 'ota-profile.json'
 $profileState=@{
  Root=$root;RuntimeRoot=$runtime;RuntimeStatusPath=$status;Origin=$Origin;PinnedOrigin=$Origin;ExpectedChannel=$Channel;
  PowerShell=$PowerShell;PowerShellSha256=$PowerShellSha256;Catalog=$Catalog;PairingTokenFile=$PairingTokenFile;SapProfile=$SapProfile;
  PublisherModulus=[Convert]::ToBase64String($p.Modulus);PublisherExponent=[Convert]::ToBase64String($p.Exponent);
  DeviceId=$DeviceId.ToString();DeviceCngKeyName=$name;PreviewOidcFile=$PreviewOidcFile;
  DeltaPlanScriptSha256=$DeltaPlanScriptSha256; SignerKeyId=$SignerKeyId;InstallId=$install;EnrollmentStartId=$boot;PilotNoBusiness=[bool]$PilotNoBusiness
  SeedReleaseId=if($SeedReleaseId -ne [guid]::Empty){$SeedReleaseId.ToString()}else{''}
 }
 if($pinCount -eq 4){
  $profileState.OneShotProcessSha256=$OneShotProcessSha256
  $profileState.Node=$Node
  $profileState.NodeSha256=$NodeSha256
  $profileState.OneShotDriverSha256=$OneShotDriverSha256
 }
 Write-OtaState $profile $profileState
 $complete=$true
 [pscustomobject]@{ProfilePath=$profile;DeviceId=$DeviceId.ToString();EnrollmentStartId=$boot;DeviceProofPublicKey=$public}
}finally{if(-not $complete){$handle.Delete()};$handle.Dispose()}
