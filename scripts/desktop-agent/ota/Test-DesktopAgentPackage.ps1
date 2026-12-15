#Requires -Version 7.2
# Synthetic fixtures only; never touches installed worker, credentials, network, or SAP.
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'Verify-DesktopAgentPackage.ps1')
function Test-Hash([byte[]]$Bytes) { [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($Bytes)).ToLowerInvariant() }
function Require-Rejection([scriptblock]$Case,[string]$Code) {
    $reason=$null
    try { & $Case | Out-Null } catch { $reason=$_.Exception.Message }
    if (-not $reason -or -not $reason.Contains($Code,[StringComparison]::Ordinal)) { throw "Expected $Code, got $reason" }
}
$root=Join-Path ([IO.Path]::GetTempPath()) ('sig-ota-synthetic-'+[guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($root)
$stage=Join-Path $root 'stage'
[void][IO.Directory]::CreateDirectory($stage)
$zipPath=Join-Path $root 'fixture.zip'
$rsa=[Security.Cryptography.RSA]::Create(2048)
function Write-ZipFixture([string]$Path, [byte[]]$Bytes, [int]$Attributes=0) {
    [IO.File]::Delete($zipPath)
    $handle=[IO.File]::OpenWrite($zipPath)
    try {
        $archive=[IO.Compression.ZipArchive]::new($handle,[IO.Compression.ZipArchiveMode]::Create)
        try {
            $entry=$archive.CreateEntry($Path)
            $entry.ExternalAttributes=$Attributes
            $s=$entry.Open()
            try { $s.Write($Bytes,0,$Bytes.Length) } finally { $s.Dispose() }
        } finally { $archive.Dispose() }
    } finally { $handle.Dispose() }
}
function New-FixtureArgs([string]$ZipName,[string]$ManifestName='Run-DesktopAgent.ps1',[int]$Attributes=0) {
    $payload=[Text.Encoding]::UTF8.GetBytes('throw "NOT EXECUTED"')
    Write-ZipFixture $ZipName $payload $Attributes
    $package=[IO.File]::ReadAllBytes($zipPath)
    $rid=[guid]::NewGuid()
    $manifest=[ordered]@{schemaVersion=1;platform='windows';architecture='x64';channel='staging';releaseId=$rid.ToString();version='1.0.0';sequence=2;notBefore='2026-12-13T00:00:00.000Z';expiresAt='2026-12-21T00:00:00.000Z';packageSha256=(Test-Hash $package);packageBytes=$package.Length;files=@(@{path=$ManifestName;bytes=$payload.Length;sha256=(Test-Hash $payload)})}
    $bytes=[Text.Encoding]::UTF8.GetBytes((ConvertTo-Json $manifest -Compress -Depth 6))
    $key=$rsa.ExportParameters($false)
    @{
      ManifestBytes=$bytes; SignatureBytes=$rsa.SignData($bytes,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)
      ExpectedManifestSha256=(Test-Hash $bytes); ExpectedReleaseId=$rid; ExpectedVersion='1.0.0'; ExpectedSequence=2; LastInstalledSequence=1
      LocalTrustedKeyModulusBase64=[Convert]::ToBase64String($key.Modulus); LocalTrustedKeyExponentBase64=[Convert]::ToBase64String($key.Exponent)
      LocalPackagePath=$zipPath;LocalStagingRoot=$stage;Now=[DateTimeOffset]'2026-12-14T00:00:00Z'
    }
}
try {
    $fixture=New-FixtureArgs 'Run-DesktopAgent.ps1'
    $accepted=Test-DesktopAgentOtaPackage @fixture
    if ($accepted.status -ne 'STAGED' -or -not (Test-Path (Join-Path $accepted.path 'Run-DesktopAgent.ps1'))) { throw 'valid fixture did not stage' }
    $fixture.LastInstalledSequence=2
    Require-Rejection { Test-DesktopAgentOtaPackage @fixture } 'INVALID_RELEASE'
    $fixture.LastInstalledSequence=1
    $fixture.Now=[DateTimeOffset]'2026-12-22T00:00:00Z'
    Require-Rejection { Test-DesktopAgentOtaPackage @fixture } 'PACKAGE_EXPIRED_OR_NOT_YET_VALID'
    $fixture.Now=[DateTimeOffset]'2026-12-14T00:00:00Z'
    $fixture.SignatureBytes[0]=$fixture.SignatureBytes[0] -bxor 1
    Require-Rejection { Test-DesktopAgentOtaPackage @fixture } 'SIGNATURE_INVALID'
    $fixture=New-FixtureArgs 'Run-DesktopAgent.ps1'
    $corrupt=[IO.File]::ReadAllBytes($zipPath)
    $corrupt[0]=$corrupt[0] -bxor 1
    [IO.File]::WriteAllBytes($zipPath,$corrupt)
    Require-Rejection { Test-DesktopAgentOtaPackage @fixture } 'PACKAGE_DIGEST_MISMATCH'
    $fixture=New-FixtureArgs '../Run-DesktopAgent.ps1'
    Require-Rejection { Test-DesktopAgentOtaPackage @fixture } 'UNSAFE_ZIP_ENTRY'
    $fixture=New-FixtureArgs 'device-token.dpapi' 'device-token.dpapi'
    Require-Rejection { Test-DesktopAgentOtaPackage @fixture } 'INVALID_MANIFEST_ENTRY'
    $fixture=New-FixtureArgs 'Run-DesktopAgent.ps1' 'Run-DesktopAgent.ps1' -1610612736
    Require-Rejection { Test-DesktopAgentOtaPackage @fixture } 'UNSAFE_ZIP_ENTRY'
    if (@(Get-ChildItem -LiteralPath $stage).Count -ne 1) { throw 'Rejected package created staging paths' }
    'OTA synthetic verifier: 8 checks passed'
} finally { $rsa.Dispose(); [IO.Directory]::Delete($root,$true) }
