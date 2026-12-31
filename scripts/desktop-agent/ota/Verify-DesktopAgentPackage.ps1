#Requires -Version 7.2
# Shared verifier. ExpectedChannel must come from the local pinned profile, never a claim or manifest.
Set-StrictMode -Version Latest

function Assert-OtaHash([string]$Hash) {
    if ($Hash -cnotmatch '^[0-9a-f]{64}$') { throw 'INVALID_HASH' }
}
function Get-OtaHexDigest([IO.Stream]$Stream) {
    $sha=[Security.Cryptography.SHA256]::Create()
    try { [Convert]::ToHexString($sha.ComputeHash($Stream)).ToLowerInvariant() }
    finally { $sha.Dispose() }
}
function Assert-OtaKeys([Text.Json.JsonElement]$Node, [string[]]$Keys) {
    if ($Node.ValueKind -ne [Text.Json.JsonValueKind]::Object) { throw 'BAD_MANIFEST_SCHEMA' }
    $names=[Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    foreach ($property in $Node.EnumerateObject()) {
        if ($property.Name -cnotin $Keys -or -not $names.Add($property.Name)) { throw 'BAD_MANIFEST_SCHEMA' }
    }
    if ($names.Count -ne $Keys.Count) { throw 'BAD_MANIFEST_SCHEMA' }
}
function Get-OtaTime([Text.Json.JsonElement]$Node) {
    $value=$Node.GetString()
    if ($value -cnotmatch '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$') { throw 'INVALID_TIMESTAMP' }
    [DateTimeOffset]::Parse($value, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AssumeUniversal)
}
function Assert-OtaLocalDirectory([string]$Path) {
    $item=[IO.DirectoryInfo]::new([IO.Path]::GetFullPath($Path))
    if (-not $item.Exists -or $item.Root.FullName.StartsWith('\\')) { throw 'INVALID_STAGE_ROOT' }
    while ($null -ne $item) {
        if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'STAGE_ROOT_REPARSE_POINT' }
        $item=$item.Parent
    }
}
function Test-DesktopAgentOtaPackage {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][byte[]]$ManifestBytes,
        [Parameter(Mandatory)][byte[]]$SignatureBytes,
        # This pin comes from the baked-in local launcher, never from a server response.
        [Parameter(Mandatory)][string]$LocalTrustedKeyModulusBase64,
        [Parameter(Mandatory)][string]$LocalTrustedKeyExponentBase64,
        [Parameter(Mandatory)][guid]$ExpectedReleaseId,
        [Parameter(Mandatory)][long]$ExpectedSequence,
        [Parameter(Mandatory)][long]$LastInstalledSequence,
        [Parameter(Mandatory)][string]$ExpectedVersion,
        [Parameter(Mandatory)][string]$ExpectedManifestSha256,
        [Parameter(Mandatory)][string]$LocalPackagePath,
        # Existing dedicated directory controlled by the same user as the interactive launcher.
        [Parameter(Mandatory)][string]$LocalStagingRoot,
        [Parameter(Mandatory)][ValidateSet('staging','production')][string]$ExpectedChannel,
        [DateTimeOffset]$Now = [DateTimeOffset]::UtcNow,
        [byte[]]$PermanentSeedAuthorizationBytes,
        [byte[]]$PermanentSeedAuthorizationSignature
    )
    $ErrorActionPreference='Stop'
    if ($ManifestBytes.Length -gt 65536 -or $ManifestBytes.Length -lt 2 -or $SignatureBytes.Length -gt 1024 -or $SignatureBytes.Length -lt 256) { throw 'BAD_MANIFEST_SIZE' }
    Assert-OtaHash $ExpectedManifestSha256
    if ([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($ManifestBytes)).ToLowerInvariant() -cne $ExpectedManifestSha256) { throw 'MANIFEST_DIGEST_MISMATCH' }
    $rsa=[Security.Cryptography.RSA]::Create()
    try {
        $publicKey=[Security.Cryptography.RSAParameters]::new()
        $publicKey.Modulus=[Convert]::FromBase64String($LocalTrustedKeyModulusBase64)
        $publicKey.Exponent=[Convert]::FromBase64String($LocalTrustedKeyExponentBase64)
        $rsa.ImportParameters($publicKey)
        if ($rsa.KeySize -lt 2048 -or -not $rsa.VerifyData($ManifestBytes,$SignatureBytes,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)) { throw 'SIGNATURE_INVALID' }
        $permanent=$null
        if($PSBoundParameters.ContainsKey('PermanentSeedAuthorizationBytes') -or $PSBoundParameters.ContainsKey('PermanentSeedAuthorizationSignature')){
            if($LastInstalledSequence -ne 0 -or $rsa.KeySize -lt 3072 -or $PermanentSeedAuthorizationBytes.Length -lt 1 -or $PermanentSeedAuthorizationBytes.Length -gt 4096 -or $PermanentSeedAuthorizationSignature.Length -lt 256 -or $PermanentSeedAuthorizationSignature.Length -gt 1024 -or
              -not $rsa.VerifyData($PermanentSeedAuthorizationBytes,$PermanentSeedAuthorizationSignature,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)){throw 'PERMANENT_SEED_AUTHORIZATION_INVALID'}
            $pdoc=[Text.Json.JsonDocument]::Parse([ReadOnlyMemory[byte]]::new($PermanentSeedAuthorizationBytes))
            try{
             Assert-OtaKeys $pdoc.RootElement @('schemaVersion','purpose','origin','channel','releaseId','sequence','version','manifestSha256','packageSha256')
             $permanent=$pdoc.RootElement.Clone()
            }finally{$pdoc.Dispose()}
        }
    } finally { $rsa.Dispose() }

    $opts=[Text.Json.JsonDocumentOptions]::new()
    $opts.MaxDepth=8
    $doc=[Text.Json.JsonDocument]::Parse([ReadOnlyMemory[byte]]::new($ManifestBytes),$opts)
    try {
        $manifest=$doc.RootElement
        Assert-OtaKeys $manifest @('schemaVersion','platform','architecture','channel','releaseId','version','sequence','notBefore','expiresAt','packageSha256','packageBytes','files')
        if ($manifest.GetProperty('schemaVersion').GetInt32() -ne 1 -or
            $manifest.GetProperty('platform').GetString() -cne 'windows' -or
            $manifest.GetProperty('architecture').GetString() -cne 'x64' -or
            $manifest.GetProperty('channel').GetString() -cne $ExpectedChannel) { throw 'UNSUPPORTED_PACKAGE' }
        $rid=$manifest.GetProperty('releaseId').GetGuid()
        $version=$manifest.GetProperty('version').GetString()
        $sequence=$manifest.GetProperty('sequence').GetInt64()
        if ($rid -eq [guid]::Empty -or $rid -ne $ExpectedReleaseId -or $version -cnotmatch '^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}(?:-[a-z0-9.-]{1,24})?$' -or
            $version -cne $ExpectedVersion -or $sequence -ne $ExpectedSequence -or $sequence -le $LastInstalledSequence -or $sequence -le 0 -or $LastInstalledSequence -lt 0) { throw 'INVALID_RELEASE' }
        $notBefore=Get-OtaTime ($manifest.GetProperty('notBefore'))
        $expiresAt=Get-OtaTime ($manifest.GetProperty('expiresAt'))
        if ($expiresAt -le $notBefore -or ($expiresAt-$notBefore).TotalDays -gt 30 -or $Now -lt $notBefore) { throw 'PACKAGE_EXPIRED_OR_NOT_YET_VALID' }
        if($null -ne $permanent){
          $origin=$permanent.GetProperty('origin').GetString()
          if($permanent.GetProperty('schemaVersion').GetInt32() -ne 1 -or $permanent.GetProperty('purpose').GetString() -cne 'desktop-agent-permanent-seed' -or
             $permanent.GetProperty('channel').GetString() -cne $ExpectedChannel -or
             ($ExpectedChannel -ceq 'production' -and $origin -cne 'https://sigactiva.vercel.app') -or ($ExpectedChannel -ceq 'staging' -and $origin -cnotmatch '^https://sig-activa-[a-z0-9]{9}-hudas-projects-b6a5213c\.vercel\.app$') -or
             $permanent.GetProperty('releaseId').GetGuid() -ne $rid -or $permanent.GetProperty('sequence').GetInt64() -ne $sequence -or $permanent.GetProperty('version').GetString() -cne $version -or
             $permanent.GetProperty('manifestSha256').GetString() -cne $ExpectedManifestSha256 -or $permanent.GetProperty('packageSha256').GetString() -cne $manifest.GetProperty('packageSha256').GetString()){throw 'PERMANENT_SEED_SCOPE'}
        }elseif($Now -ge $expiresAt){throw 'PACKAGE_EXPIRED_OR_NOT_YET_VALID'}
        $byteLimit=8MB
        $packageBytes=$manifest.GetProperty('packageBytes').GetInt64()
        $packageHash=$manifest.GetProperty('packageSha256').GetString()
        Assert-OtaHash $packageHash
        if ($packageBytes -le 0 -or $packageBytes -gt $byteLimit) { throw 'INVALID_PACKAGE_SIZE' }

        # Fixed paths; cannot alter configuration, token, credential helpers, trust root or updater.
        $legacyAllow=@('Run-DesktopAgent.ps1','AgentControlPanel.ps1','Run-SettlementActual.ps1','Run-SettlementPilot.ps1','settlement/settlement_actual_adapter.py','settlement/settlement_test_adapter.py','settlement/settlement_koc4_parallel.py')
        # The layout is trusted local maintenance/installer data, never an
        # instruction supplied by the downloaded manifest.
        $sharedPath=Join-Path $PSScriptRoot 'shared-session-files.json'
        $shared=@()
        if(Test-Path -LiteralPath $sharedPath -PathType Leaf){
          $shared=@(Get-Content -LiteralPath $sharedPath -Raw|ConvertFrom-Json)
          if($shared.Count -lt 10 -or @($shared|Select-Object -Unique).Count -ne $shared.Count){throw 'OTA_SHARED_LAYOUT'}
        }
        $priorShared=@(Get-Content -LiteralPath (Join-Path $PSScriptRoot 'shared-session-legacy-files.json') -Raw|ConvertFrom-Json)
        if($priorShared.Count -ne 20 -or $shared.Count -ne 26 -or @($priorShared|Select-Object -Unique).Count -ne 20 -or @($priorShared|Where-Object {$_ -cnotin $shared}).Count){throw 'OTA_SHARED_LAYOUT'}
        $allow=@($legacyAllow+$shared|Select-Object -Unique)

        $declared=[Collections.Generic.Dictionary[string,object]]::new([StringComparer]::Ordinal)
        $files=$manifest.GetProperty('files')
        if ($files.GetArrayLength() -lt 1 -or $files.GetArrayLength() -gt $allow.Count) { throw 'BAD_MANIFEST_FILE_COUNT' }
        $total=0L
        foreach ($file in $files.EnumerateArray()) {
            Assert-OtaKeys $file @('path','sha256','bytes')
            $name=$file.GetProperty('path').GetString()
            $hash=$file.GetProperty('sha256').GetString()
            $bytes=$file.GetProperty('bytes').GetInt64()
            Assert-OtaHash $hash
            if ($name -cnotin $allow -or $declared.ContainsKey($name) -or $bytes -le 0 -or $bytes -gt 2MB) { throw 'INVALID_MANIFEST_ENTRY' }
            $total += $bytes
            if ($total -gt $byteLimit) { throw 'PACKAGE_TOO_LARGE' }
            $declared.Add($name,@{hash=$hash;bytes=$bytes})
        }
        if(@($declared.Keys | Where-Object {$_ -cnotin $legacyAllow}).Count -gt 0){
          $fullMatch=$declared.Count -eq $shared.Count -and -not @($shared|Where-Object {-not $declared.ContainsKey($_)}).Count
          $legacyMatch=$declared.Count -eq $priorShared.Count -and -not @($priorShared|Where-Object {-not $declared.ContainsKey($_)}).Count
          if(-not ($fullMatch -or $legacyMatch)){throw 'OTA_SHARED_LAYOUT_INCOMPLETE'}
        }
    } finally { $doc.Dispose() }
    if($null -ne $permanent -and @('Run-DesktopAgent.ps1','Run-SettlementActual.ps1','settlement/settlement_actual_adapter.py','settlement/settlement_test_adapter.py','settlement/settlement_koc4_parallel.py'|Where-Object {-not $declared.ContainsKey($_)}).Count -gt 0){throw 'PERMANENT_SEED_INCOMPLETE'}
    Assert-OtaLocalDirectory $LocalStagingRoot
    $inFile=[IO.File]::Open($LocalPackagePath,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
    try {
        if ($inFile.Length -ne $packageBytes -or (Get-OtaHexDigest $inFile) -cne $packageHash) { throw 'PACKAGE_DIGEST_MISMATCH' }
        $inFile.Position=0
        $zip=[IO.Compression.ZipArchive]::new($inFile,[IO.Compression.ZipArchiveMode]::Read,$true)
        try {
            if ($zip.Entries.Count -ne $declared.Count) { throw 'ZIP_ENTRY_COUNT_MISMATCH' }
            $entries=[Collections.Generic.Dictionary[string,object]]::new([StringComparer]::Ordinal)
            foreach ($entry in $zip.Entries) {
                $name=$entry.FullName
                # Only absent or regular Unix file type, and reject DOS directory/reparse attributes.
                $external=$entry.ExternalAttributes
                $type=($external -shr 16) -band 0xF000
                if (-not $declared.ContainsKey($name) -or $entries.ContainsKey($name) -or
                    $type -notin 0,0x8000 -or ($external -band 0x410) -ne 0 -or
                    $entry.Length -ne $declared[$name].bytes) { throw 'UNSAFE_ZIP_ENTRY' }
                $entries.Add($name,$entry)
            }
            $candidate=[IO.Path]::Combine([IO.Path]::GetFullPath($LocalStagingRoot),[guid]::NewGuid().ToString('N'))
            [void][IO.Directory]::CreateDirectory($candidate)
            try {
                $buffer=[byte[]]::new(65536)
                foreach ($name in $declared.Keys) {
                    $target=[IO.Path]::Combine($candidate,$name)
                    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target))
                    $output=[IO.File]::Open($target,[IO.FileMode]::CreateNew,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
                    try {
                        $entryStream=$entries[$name].Open()
                        try {
                            $actual=0L
                            while (($read=$entryStream.Read($buffer,0,$buffer.Length)) -gt 0) {
                                $actual+=$read
                                if ($actual -gt $declared[$name].bytes) { throw 'ZIP_INFLATION_MISMATCH' }
                                $output.Write($buffer,0,$read)
                            }
                        } finally { $entryStream.Dispose() }
                        $output.Position=0
                        if ($actual -ne $declared[$name].bytes -or (Get-OtaHexDigest $output) -cne $declared[$name].hash) { throw 'ZIP_PAYLOAD_DIGEST_MISMATCH' }
                        $output.Flush($true)
                    } finally { $output.Dispose() }
                }
                $runner=Join-Path $candidate 'Run-DesktopAgent.ps1'
                if(-not (Test-Path -LiteralPath $runner -PathType Leaf)){throw 'OTA_RUNNER_REQUIRED'}
                $runnerHash=(Get-FileHash -LiteralPath $runner -Algorithm SHA256).Hash.ToLowerInvariant()
                [pscustomobject]@{status='STAGED';releaseId=$rid;version=$version;sequence=$sequence;path=$candidate;manifestSha256=$ExpectedManifestSha256;PackageSha256=$packageHash;RunnerSha256=$runnerHash}
            } catch {
                [IO.Directory]::Delete($candidate,$true)
                throw
            }
        } finally { $zip.Dispose() }
    } finally { $inFile.Dispose() }
}
