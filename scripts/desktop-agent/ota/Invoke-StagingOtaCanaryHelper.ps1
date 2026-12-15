#Requires -Version 7.2
[CmdletBinding()]param([Parameter(Mandatory)][ValidateSet('Pair','Verify')][string]$Action)
$ErrorActionPreference='Stop'
if(-not $IsWindows){throw 'Staging OTA canary is Windows-only.'}
$root=Join-Path $env:LOCALAPPDATA 'SIGActiva\DesktopAgentOtaStaging'
. (Join-Path $PSScriptRoot 'Verify-DesktopAgentPackage.ps1')
Assert-OtaLocalDirectory $root
function Assert-CanaryFile([string]$Path,[long]$Maximum){
 $f=[IO.FileInfo]::new($Path)
 if(-not $f.Exists -or $f.Length -gt $Maximum -or ($f.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0){throw 'CANARY_FILE_INVALID'}
}
if($Action -ceq 'Pair'){
 $file=Join-Path $root 'staging-token.dpapi';Assert-CanaryFile $file 16384
 $secured=(Get-Content -LiteralPath $file -Raw).Trim()|ConvertTo-SecureString
 $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secured)
 try{
  $value=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  if($value -cnotmatch '^[a-f0-9]{64}$'){throw 'CANARY_INVALID_PAIRING'}
  # Private standard-output pipe to the fixed supervisor, not terminal output.
  [Console]::Out.Write($value)
 }finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)}
 return
}
$inputText=[Console]::In.ReadToEnd()
if($inputText.Length -gt 150000){throw 'CANARY_REQUEST_TOO_LARGE'}
$r=ConvertFrom-Json -InputObject $inputText -AsHashtable -Depth 8
if($r.inboxId -cnotmatch '^[0-9a-f]{32}$'){throw 'CANARY_INVALID_INBOX'}
$zip=Join-Path $root ('inbox\'+$r.inboxId+'.zip')
Assert-CanaryFile $zip 8388608
$manifest=[Convert]::FromBase64String($r.manifest)
$inner=ConvertFrom-Json -InputObject ([Text.Encoding]::UTF8.GetString($manifest)) -AsHashtable -Depth 8
$runners=@($inner.files|Where-Object {$_.path -ceq 'Run-DesktopAgent.ps1'})
$panels=@($inner.files|Where-Object {$_.path -ceq 'AgentControlPanel.ps1'})
$isVisual=$inner.sequence -eq 2
if($runners.Count -ne 1 -or $panels.Count -ne ([int]$isVisual) -or @($inner.files).Count -ne (1+[int]$isVisual)){
 throw 'CANARY_PACKAGE_CONTENTS_INVALID'
}
$verifier=@{
 ManifestBytes=$manifest;SignatureBytes=[Convert]::FromBase64String($r.signature);
 LocalTrustedKeyModulusBase64=$r.modulus;LocalTrustedKeyExponentBase64=$r.exponent;
 ExpectedReleaseId=[guid]$r.releaseId;ExpectedSequence=[long]$r.sequence;LastInstalledSequence=[long]$r.highWater;
 ExpectedVersion=$r.version;ExpectedManifestSha256=$r.manifestSha256;
 LocalPackagePath=$zip;LocalStagingRoot=(Join-Path $root 'slots')
}
$v=Test-DesktopAgentOtaPackage @verifier
ConvertTo-Json -Compress @{status=$v.status;releaseId=$v.releaseId;sequence=$v.sequence;version=$v.version;manifestSha256=$v.manifestSha256;
 slot=[IO.Path]::GetFileName($v.path);runnerSha256=$runners[0].sha256}
