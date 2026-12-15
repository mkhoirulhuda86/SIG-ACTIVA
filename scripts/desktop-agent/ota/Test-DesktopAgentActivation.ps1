#Requires -Version 7.2
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'Invoke-DesktopAgentActivation.ps1')
function Assert-Equal($Actual,$Expected,[string]$Case) {
    if ($Actual -cne $Expected) { throw "FAIL ${Case}: expected $Expected, got $Actual" }
}
function Test-Hash([byte[]]$Bytes) { [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($Bytes)).ToLowerInvariant() }
$root=Join-Path ([IO.Path]::GetTempPath()) ('sig-ota-activation-'+[guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($root)
$slots=Join-Path $root 'slots'
$slot=[guid]::NewGuid().ToString('N')
[void][IO.Directory]::CreateDirectory((Join-Path $slots $slot))
$zipPath=Join-Path $root 'fixture.zip'
$pointer=Join-Path $root 'current.json'
$journal=Join-Path $root 'activation.json'
$first=@{slot=$slot;version='1.0.0';sequence=[long]1;manifestSha256=('a'*64)}
Write-OtaState $pointer $first
$rsa=[Security.Cryptography.RSA]::Create(2048)
function New-ActivationFixture([long]$Sequence,[string]$Version) {
    [IO.File]::Delete($zipPath)
    $payload=[Text.Encoding]::UTF8.GetBytes('throw "OTA payload must not execute in synthetic test"')
    $f=[IO.File]::OpenWrite($zipPath)
    try {
        $z=[IO.Compression.ZipArchive]::new($f,[IO.Compression.ZipArchiveMode]::Create)
        try {
            $entry=$z.CreateEntry('Run-DesktopAgent.ps1'); $entry.ExternalAttributes=0
            $h=$entry.Open()
            try { $h.Write($payload,0,$payload.Length) } finally { $h.Dispose() }
        } finally { $z.Dispose() }
    } finally { $f.Dispose() }
    $archive=[IO.File]::ReadAllBytes($zipPath)
    $rid=[guid]::NewGuid()
    $now=[DateTimeOffset]::UtcNow
    $meta=[ordered]@{schemaVersion=1;platform='windows';architecture='x64';channel='staging';releaseId=$rid.ToString();version=$Version;sequence=$Sequence
        notBefore=$now.AddMinutes(-1).ToString("yyyy-MM-ddTHH:mm:ss.fff'Z'");expiresAt=$now.AddMinutes(5).ToString("yyyy-MM-ddTHH:mm:ss.fff'Z'")
        packageSha256=(Test-Hash $archive);packageBytes=$archive.Length
        files=@(@{path='Run-DesktopAgent.ps1';sha256=(Test-Hash $payload);bytes=$payload.Length})}
    $manifest=[Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $meta -Depth 6 -Compress))
    $pin=$rsa.ExportParameters($false)
    @{ManifestBytes=$manifest;SignatureBytes=$rsa.SignData($manifest,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)
        LocalTrustedKeyModulusBase64=[Convert]::ToBase64String($pin.Modulus);LocalTrustedKeyExponentBase64=[Convert]::ToBase64String($pin.Exponent)
        ExpectedReleaseId=$rid;ExpectedSequence=$Sequence;ExpectedVersion=$Version;ExpectedManifestSha256=(Test-Hash $manifest);LocalPackagePath=$zipPath}
}
function Invoke-Synthetic([hashtable]$Fixture) {
    $arg=@{LocalStateRoot=$root;AcquireLocalIdleReservation={
            if ($script:busy) { return }
            # Disposable synthetic reservation only. No real job or mutex is touched.
            return [IO.MemoryStream]::new()
        };StopLocal={ return -not $script:stopBlocked };LaunchLocal={
            param($candidate,$version,$hash,$challenge)
            # Run only a fixed inert local process. No executable or command from staged payload.
            $psi=[Diagnostics.ProcessStartInfo]::new()
            $psi.FileName=[Environment]::ProcessPath
            $psi.UseShellExecute=$false; $psi.CreateNoWindow=$true
            foreach($part in @('-NoProfile','-NonInteractive','-Command','exit 0')) { $psi.ArgumentList.Add($part) }
            $proc=[Diagnostics.Process]::Start($psi)
            try {
                if (-not $proc.WaitForExit(10000)) { $proc.Kill(); return }
                if ($proc.ExitCode -ne 0) { return }
                $script:launches++
                @{version=$version;manifestSha256=$hash;challenge=$challenge}
            } finally { $proc.Dispose() }
        };CheckLocal={
            param($instance,$challenge)
            if ($instance.version -ceq $script:failedVersion) { $instance.challenge='stale' }
            $instance.ready=$true
            $instance
        }}
    if ($null -ne $Fixture) { $arg.PackageVerifierArguments=$Fixture }
    Invoke-DesktopAgentOtaActivation @arg
}
try {
    $script:busy=$true; $script:stopBlocked=$false; $script:failedVersion=''; $script:launches=0
    $fixture=New-ActivationFixture 2 '1.1.0'
    Assert-Equal (Invoke-Synthetic $fixture).status 'DEFERRED' 'busy'
    Assert-Equal $script:launches 0 'busy does not launch'
    Assert-Equal (Read-OtaState $pointer).version '1.0.0' 'busy leaves active version'
    $script:busy=$false
    Assert-Equal (Invoke-Synthetic $fixture).status 'HEALTHY' 'restart validated'
    Assert-Equal (Read-OtaState $pointer).version '1.1.0' 'pointer switch'
    $script:failedVersion='1.2.0'
    $bad=New-ActivationFixture 3 '1.2.0'
    Assert-Equal (Invoke-Synthetic $bad).status 'ROLLED_BACK' 'wrong health challenge rolls back'
    Assert-Equal (Read-OtaState $pointer).version '1.1.0' 'rollback pointer'
    $denied=$false
    try { Invoke-Synthetic $bad | Out-Null } catch { $denied=$_.Exception.Message -match 'INVALID_RELEASE' }
    Assert-Equal $denied $true 'replay fenced after rollback'
    $current=Read-OtaState $pointer
    $failed=Read-OtaState $journal
    $failed.status='SWITCHING' # model power loss after pointer switch before replacement ack
    Write-OtaState $journal $failed
    Write-OtaState $pointer $failed.next
    $failedPath=Get-OtaSlot $slots $failed.next.slot
    # Simulate a missing staged payload after interruption; the previous slot must remain recoverable.
    [IO.File]::Delete((Join-Path $failedPath 'Run-DesktopAgent.ps1'))
    [IO.Directory]::Delete($failedPath)
    Assert-Equal (Invoke-Synthetic $null).reason 'CRASH_RECOVERY' 'crash recovery'
    Assert-Equal (Read-OtaState $pointer).version $current.version 'crash restores prior pointer'
    $script:stopBlocked=$true
    $blocked=New-ActivationFixture 4 '1.3.0'
    $launchesBefore=$script:launches
    Assert-Equal (Invoke-Synthetic $blocked).status 'RECOVERY_REQUIRED' 'unconfirmed stop'
    Assert-Equal $script:launches $launchesBefore 'unconfirmed stop never launches'
    Assert-Equal (Read-OtaState $pointer).version $current.version 'unconfirmed stop leaves pointer'
    'OTA synthetic activation: 13 assertions passed'
} finally { $rsa.Dispose(); [IO.Directory]::Delete($root,$true) }
