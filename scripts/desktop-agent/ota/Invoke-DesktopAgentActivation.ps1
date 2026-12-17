#Requires -Version 7.2
# Shared Windows activation; callbacks are supplied by local trusted supervisor, never by server/package.
. (Join-Path $PSScriptRoot 'Verify-DesktopAgentPackage.ps1')
Set-StrictMode -Version Latest

function Write-OtaState([string]$Path,[hashtable]$State) {
    $temp=$Path+'.tmp.'+[guid]::NewGuid().ToString('N')
    $stream=[IO.File]::Open($temp,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
    try {
        $data=[Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $State -Depth 5 -Compress))
        $stream.Write($data,0,$data.Length)
        $stream.Flush($true)
    } finally { $stream.Dispose() }
    try { [IO.File]::Move($temp,$Path,$true) }
    finally { [IO.File]::Delete($temp) }
}
function Read-OtaState([string]$Path) {
    $item=[IO.FileInfo]::new($Path)
    if (-not $item.Exists -or $item.Length -gt 65536 -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'UNSAFE_OTA_STATE' }
    ConvertFrom-Json -AsHashtable -InputObject ([IO.File]::ReadAllText($Path)) -Depth 5
}
function Get-OtaSlot([string]$Root,[string]$Name) {
    if ($Name -cnotmatch '^[0-9a-f]{32}$') { throw 'INVALID_OTA_SLOT' }
    $path=[IO.Path]::Combine($Root,$Name)
    Assert-OtaLocalDirectory $path
    $path
}
function Assert-OtaSlotIdentity([hashtable]$State,[string]$Root) {
    if ($State.slot -cnotmatch '^[0-9a-f]{32}$') { throw 'INVALID_OTA_SLOT' }
    if ($Root) { [void](Get-OtaSlot $Root $State.slot) }
    Assert-OtaHash $State.manifestSha256
    Assert-OtaHash $State.packageSha256
    Assert-OtaHash $State.runnerSha256
    if ($State.version -cnotmatch '^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}(?:-[a-z0-9.-]{1,24})?$' -or $State.sequence -isnot [long] -or $State.sequence -lt 0) {
        throw 'INVALID_OTA_STATE'
    }
}
function Test-OtaSlotIdentity([hashtable]$A,[hashtable]$B) {
    $A.slot -ceq $B.slot -and $A.version -ceq $B.version -and
        $A.sequence -eq $B.sequence -and $A.manifestSha256 -ceq $B.manifestSha256 -and
        $A.packageSha256 -ceq $B.packageSha256 -and $A.runnerSha256 -ceq $B.runnerSha256
}
function Invoke-OtaLaunchCheck([string]$SlotRoot,[hashtable]$Slot,[scriptblock]$LaunchLocal,[scriptblock]$CheckLocal) {
    $challenge=[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant()
    $path=Get-OtaSlot $SlotRoot $Slot.slot
    # Callback may start only a fixed, locally approved launcher, and must return opaque process identity.
    $instance=& $LaunchLocal $path $Slot $challenge
    if ($null -eq $instance) { return $false }
    # Supervisor must enforce a finite deadline. The verifier itself runs no executable.
    $health=& $CheckLocal $instance $challenge
    return ($null -ne $health -and $health -is [Collections.IDictionary] -and
        $health.challenge -ceq $challenge -and $health.version -ceq $Slot.version -and
        $health.manifestSha256 -ceq $Slot.manifestSha256 -and $health.ready -is [bool] -and $health.ready)
}
function Save-OtaVerifiedManifest([string]$Root,[string]$Digest,[byte[]]$Manifest,[byte[]]$Signature) {
    Assert-OtaHash $Digest
    if ($Manifest.Length -lt 2 -or $Manifest.Length -gt 65536 -or
        $Signature.Length -lt 256 -or $Signature.Length -gt 1024) { throw 'OTA_SIDECAR_SIZE' }
    if ([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($Manifest)).ToLowerInvariant() -cne $Digest) { throw 'OTA_SIDECAR_DIGEST' }
    $parent=[IO.Path]::Combine($Root,'verified-manifests')
    [void][IO.Directory]::CreateDirectory($parent)
    Assert-OtaLocalDirectory $parent
    $dest=[IO.Path]::Combine($parent,$Digest)
    if (-not [IO.Directory]::Exists($dest)) {
        $temp=[IO.Path]::Combine($parent,'tmp-'+[guid]::NewGuid().ToString('N'))
        [void][IO.Directory]::CreateDirectory($temp)
        try {
            Assert-OtaLocalDirectory $temp
            foreach ($name in 'manifest.json','manifest.sig') {
                $bytes=if ($name -ceq 'manifest.json') { $Manifest } else { $Signature }
                $stream=[IO.File]::Open([IO.Path]::Combine($temp,$name),[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
                try { $stream.Write([byte[]]$bytes,0,$bytes.Length); $stream.Flush($true) }
                finally { $stream.Dispose() }
            }
            [IO.Directory]::Move($temp,$dest)
        } finally {
            if ([IO.Directory]::Exists($temp)) {
                Assert-OtaLocalDirectory $temp
                foreach ($name in 'manifest.json','manifest.sig') { [IO.File]::Delete([IO.Path]::Combine($temp,$name)) }
                [IO.Directory]::Delete($temp)
            }
        }
    }
    Assert-OtaLocalDirectory $dest
    foreach ($name in 'manifest.json','manifest.sig') {
        $expected=if ($name -ceq 'manifest.json') { $Manifest } else { $Signature }
        $info=[IO.FileInfo]::new([IO.Path]::Combine($dest,$name))
        if (-not $info.Exists -or ($info.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 -or $info.Length -ne $expected.Length) { throw 'OTA_SIDECAR_CONFLICT' }
        $stream=[IO.File]::Open($info.FullName,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
        try {
            if ($stream.Length -ne $expected.Length -or (Get-OtaHexDigest $stream) -cne
                [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([byte[]]$expected)).ToLowerInvariant()) { throw 'OTA_SIDECAR_CONFLICT' }
        } finally { $stream.Dispose() }
    }
}
function Invoke-DesktopAgentOtaActivation {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$LocalStateRoot,
        # Empty when recovering an interrupted activation without re-downloading.
        [hashtable]$PackageVerifierArguments,
        [Parameter(Mandatory)][scriptblock]$AcquireLocalIdleReservation,
        [Parameter(Mandatory)][scriptblock]$StopLocal,
        [Parameter(Mandatory)][scriptblock]$LaunchLocal,
        [Parameter(Mandatory)][scriptblock]$CheckLocal
    )
    $ErrorActionPreference='Stop'
    Assert-OtaLocalDirectory $LocalStateRoot
    $root=[IO.Path]::GetFullPath($LocalStateRoot)
    $slots=[IO.Path]::Combine($root,'slots')
    Assert-OtaLocalDirectory $slots
    $pointer=[IO.Path]::Combine($root,'current.json')
    $journal=[IO.Path]::Combine($root,'activation.json')
    # No files exist in this root unless seeded by the trusted bootstrap.
    $mutexId=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($root.TrimEnd([IO.Path]::DirectorySeparatorChar).ToUpperInvariant())))
    $mutex=[Threading.Mutex]::new($false,'Local\SIGActiva-Ota-'+$mutexId)
    $held=$false; $reservation=$null
    try {
        try { $held=$mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $held=$true }
        if (-not $held) { return @{status='DEFERRED';reason='ACTIVATION_BUSY'} }
        $reservation=& $AcquireLocalIdleReservation
        if ($null -eq $reservation) { return @{status='DEFERRED';reason='AGENT_NOT_IDLE'} }
        if ($reservation -isnot [IDisposable]) { throw 'INVALID_IDLE_RESERVATION' }
        $current=Read-OtaState $pointer
        Assert-OtaSlotIdentity $current $null
        $highWater=$current.sequence
        if ([IO.File]::Exists($journal)) {
            $prior=Read-OtaState $journal
            if ($prior.highWater -isnot [long] -or $prior.highWater -lt $current.sequence) { throw 'INVALID_OTA_JOURNAL' }
            $highWater=$prior.highWater
            if ($prior.status -cin @('SWITCHING','RECOVERY_REQUIRED')) {
                Assert-OtaSlotIdentity $prior.previous $slots
                Assert-OtaSlotIdentity $prior.next $null
                if (-not (Test-OtaSlotIdentity $current $prior.next) -and -not (Test-OtaSlotIdentity $current $prior.previous)) { throw 'OTA_JOURNAL_POINTER_MISMATCH' }
                # A crash has no proven replacement health. Return only to the previous trusted slot.
                try {
                    $stopped=& $StopLocal
                    if ($stopped -isnot [bool] -or -not $stopped) { throw 'STOP_UNCONFIRMED' }
                    Write-OtaState $pointer $prior.previous
                    if (-not (Invoke-OtaLaunchCheck $slots $prior.previous $LaunchLocal $CheckLocal)) { throw 'ROLLBACK_HEALTH_FAILED' }
                    $prior.status='ROLLED_BACK'; Write-OtaState $journal $prior
                    return @{status='ROLLED_BACK';version=$prior.previous.version;reason='CRASH_RECOVERY'}
                } catch {
                    $prior.status='RECOVERY_REQUIRED'; Write-OtaState $journal $prior
                    return @{status='RECOVERY_REQUIRED';reason='CRASH_RECOVERY_FAILED'}
                }
            }
            if ($prior.status -cnotin @('HEALTHY','ROLLED_BACK')) { throw 'INVALID_OTA_JOURNAL' }
        }
        Assert-OtaSlotIdentity $current $slots
        if ($null -eq $PackageVerifierArguments) { return @{status='UNCHANGED';version=$current.version} }
        $argsForVerifier=@{} + $PackageVerifierArguments
        # Enforce the local replay fence and slot root, never caller values.
        $argsForVerifier.LastInstalledSequence=$highWater
        $argsForVerifier.LocalStagingRoot=$slots
        $argsForVerifier.Remove('Now')
        $retain=$argsForVerifier.ExpectedChannel -ceq 'production'
        if ($retain) {
            $argsForVerifier.ManifestBytes=([byte[]]$argsForVerifier.ManifestBytes).Clone()
            $argsForVerifier.SignatureBytes=([byte[]]$argsForVerifier.SignatureBytes).Clone()
        }
        $verified=Test-DesktopAgentOtaPackage @argsForVerifier
        if ($verified.status -cne 'STAGED') { throw 'RELEASE_NOT_STAGED' }
        $next=@{slot=[IO.Path]::GetFileName($verified.path);version=$verified.version;sequence=$verified.sequence;manifestSha256=$verified.manifestSha256;packageSha256=$verified.PackageSha256;runnerSha256=$verified.RunnerSha256}
        Assert-OtaSlotIdentity $next $slots
        if ($retain) { Save-OtaVerifiedManifest $root $next.manifestSha256 $argsForVerifier.ManifestBytes $argsForVerifier.SignatureBytes }
        $plan=@{status='SWITCHING';previous=$current;next=$next;highWater=$next.sequence}
        Write-OtaState $journal $plan
        try {
            $stopped=& $StopLocal
            if ($stopped -isnot [bool] -or -not $stopped) { throw 'STOP_UNCONFIRMED' }
            Write-OtaState $pointer $next
            if (-not (Invoke-OtaLaunchCheck $slots $next $LaunchLocal $CheckLocal)) { throw 'START_HEALTH_FAILED' }
            $plan.status='HEALTHY'; Write-OtaState $journal $plan
            return @{status='HEALTHY';version=$next.version;manifestSha256=$next.manifestSha256}
        } catch {
            try {
                $stopped=& $StopLocal
                if ($stopped -isnot [bool] -or -not $stopped) { throw 'STOP_UNCONFIRMED' }
                Write-OtaState $pointer $current
                if (-not (Invoke-OtaLaunchCheck $slots $current $LaunchLocal $CheckLocal)) { throw 'ROLLBACK_HEALTH_FAILED' }
                $plan.status='ROLLED_BACK'; Write-OtaState $journal $plan
                return @{status='ROLLED_BACK';version=$current.version;reason='START_HEALTH_FAILED'}
            } catch {
                $plan.status='RECOVERY_REQUIRED'; Write-OtaState $journal $plan
                return @{status='RECOVERY_REQUIRED';reason='ROLLBACK_HEALTH_UNCONFIRMED'}
            }
        }
    } finally {
        if ($reservation -is [IDisposable]) { $reservation.Dispose() }
        if ($held) { $mutex.ReleaseMutex() }
        $mutex.Dispose()
    }
}
