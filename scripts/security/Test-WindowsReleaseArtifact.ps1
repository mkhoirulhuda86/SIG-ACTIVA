#Requires -Version 5.1
#Requires -RunAsAdministrator
[CmdletBinding()]
param(
 [Parameter(Mandatory)][string]$Artifact,
 [Parameter(Mandatory)][ValidatePattern('^[0-9a-fA-F]{64}$')][string]$ExpectedSha256,
 [Parameter(Mandatory)][string]$EvidencePath,
 [ValidatePattern('^[0-9a-fA-F]{40}$')][string]$ExpectedSignerThumbprint
)
$ErrorActionPreference = 'Stop'
# Run only on a trusted, isolated Windows release validation host. Never execute
# the artifact. No Defender settings, exclusions or remediation policy changes.
$target = Get-Item -LiteralPath $Artifact
if ($target.PSIsContainer -or ($target.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Artifact must be a regular file.' }
if (Test-Path -LiteralPath $EvidencePath) { throw 'Evidence must use a new path.' }
$before = (Get-FileHash -LiteralPath $target.FullName -Algorithm SHA256).Hash
if ($before -ine $ExpectedSha256) { throw 'Artifact SHA-256 mismatch.' }
$status = Get-MpComputerStatus
if (-not $status.AntivirusEnabled -or -not $status.RealTimeProtectionEnabled -or $status.AMRunningMode -ne 'Normal' -or $null -eq $status.AntivirusSignatureAge -or $status.AntivirusSignatureAge -gt 1) {
 throw 'Defender unavailable, inactive or stale; release blocked.'
}
$signature = $null
if ($target.Extension -match '^\.(exe|dll|msi|msix|sys|ocx|cpl|scr|com)$' -or $ExpectedSignerThumbprint) {
 if (-not $ExpectedSignerThumbprint) { throw 'An independently approved signer thumbprint is required for native artifacts.' }
 $signature = Get-AuthenticodeSignature -LiteralPath $target.FullName
 if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Thumbprint -ine $ExpectedSignerThumbprint) {
  throw 'Authenticode signature/publisher validation failed.'
 }
}
$platform = Join-Path $env:ProgramData 'Microsoft\Windows Defender\Platform'
$scanner = Get-ChildItem -LiteralPath $platform -Directory -ErrorAction SilentlyContinue |
 Where-Object { $_.Name -match '^\d+\.\d+\.\d+\.\d+-\d+$' -and (Test-Path -LiteralPath (Join-Path $_.FullName 'MpCmdRun.exe')) } |
 Sort-Object { [version](($_.Name -split '-')[0]) } -Descending | Select-Object -First 1
$scannerPath = if ($scanner) { Join-Path $scanner.FullName 'MpCmdRun.exe' } else { Join-Path $env:ProgramFiles 'Windows Defender\MpCmdRun.exe' }
$scannerSignature = Get-AuthenticodeSignature -LiteralPath $scannerPath
if ($scannerSignature.Status -ne 'Valid' -or $scannerSignature.SignerCertificate.Subject -notmatch 'Microsoft') { throw 'Untrusted or unavailable scanner.' }
# Microsoft documents custom scan's non-remediating mode: exclusions ignored,
# archives scanned and detections printed. No persistent configuration changes.
# On this isolated evidence-only scan, any nonzero (detection/error) blocks release.
$scanOutput = & $scannerPath -Scan -ScanType 3 -File $target.FullName -DisableRemediation 2>&1
$scanExit = $LASTEXITCODE
if ($scanExit -ne 0) { $scanOutput | Write-Host; throw "Defender scan not clean or incomplete (exit $scanExit); release blocked." }
$after = (Get-FileHash -LiteralPath $target.FullName -Algorithm SHA256).Hash
$finalStatus = Get-MpComputerStatus
if ($after -ine $before -or -not $finalStatus.AntivirusEnabled -or -not $finalStatus.RealTimeProtectionEnabled -or $finalStatus.AMRunningMode -ne 'Normal' -or $finalStatus.AntivirusSignatureVersion -ne $status.AntivirusSignatureVersion) {
 throw 'Artifact or antivirus state changed during scan; repeat scan.'
}
$report = [ordered]@{
 schemaVersion = 1; artifact = $target.Name; bytes = $target.Length
 sha256 = $after.ToLowerInvariant(); scanUtc = [DateTime]::UtcNow.ToString('o')
 antivirus = 'Microsoft Defender Antivirus'; engine = $status.AMEngineVersion
 productVersion = $status.AMProductVersion; signatures = $status.AntivirusSignatureVersion
 signatureAgeDays = $status.AntivirusSignatureAge; scanExit = $scanExit
 authenticodeStatus = if ($signature) { [string]$signature.Status } else { 'not-applicable-to-archive' }
 signerThumbprint = if ($signature) { $signature.SignerCertificate.Thumbprint } else { $null }
 result = 'clean-at-scan-time'
}
$stream = [IO.File]::Open([IO.Path]::GetFullPath($EvidencePath), [IO.FileMode]::CreateNew)
try {
 $data = [Text.UTF8Encoding]::new($false).GetBytes(($report | ConvertTo-Json -Depth 3))
 $stream.Write($data, 0, $data.Length)
} finally { $stream.Dispose() }
$report | ConvertTo-Json -Depth 3
