param([Parameter(Mandatory)][string]$Source,[Parameter(Mandatory)][ValidatePattern('^[A-Fa-f0-9]{64}$')][string]$ExpectedRunnerSha256)
$ErrorActionPreference='Stop'
$known=$ExpectedRunnerSha256.ToUpperInvariant()
if((Get-FileHash -LiteralPath $Source).Hash -cne $known){throw 'OTA_RUNNER_BASELINE_MISMATCH'}
$src=[IO.File]::ReadAllText($Source)
$lf=$src.Replace("`r`n","`n")
function Replace-Exact([string]$original,[string]$old,[string]$new){
 $idx=$original.IndexOf($old,[StringComparison]::Ordinal)
 if($idx -lt 0 -or $original.IndexOf($old,$idx+$old.Length,[StringComparison]::Ordinal) -ge 0){throw 'OTA_PATCH_CONTEXT'}
 return $original.Substring(0,$idx)+$new+$original.Substring($idx+$old.Length)
}
$lf=Replace-Exact $lf " [switch]`$Once`n)" " [switch]`$Once,`n [switch]`$OtaStartupProbe,`n [string]`$OtaPinnedOrigin,`n [string]`$OtaRuntimeRoot`n)"
$lf=Replace-Exact $lf " Write-Status 'STARTING'`n" @'
 if($OtaStartupProbe){
   if([string]::IsNullOrWhiteSpace($OtaPinnedOrigin) -or $uri.Scheme -cne 'https' -or $uri.GetLeftPart([UriPartial]::Authority) -cne $OtaPinnedOrigin -or -not [Console]::IsInputRedirected -or -not [Console]::IsOutputRedirected){throw 'OTA_PROBE_SCOPE'}
   . (Join-Path $PSScriptRoot 'Publish-OtaWorkerStartupProof.ps1')
   $otaInput=[IO.StreamReader]::new([Console]::OpenStandardInput())
   $otaProofSent=$false
 }
 Write-Status 'STARTING'

'@
$lf=Replace-Exact $lf " Write-Host 'SIG Activa Desktop Agent. Press Ctrl+C to stop.'`n" " if(-not `$OtaStartupProbe){Write-Host 'SIG Activa Desktop Agent. Press Ctrl+C to stop.'}`n"
$anchor="   `$loginCommand=`$ping.PSObject.Properties['hasSapLoginCommand']"
$lf=Replace-Exact $lf $anchor @'
   if($OtaStartupProbe -and -not $otaProofSent){
     $otaProofSent=Publish-OtaWorkerStartupProof -Enabled $true -OwnsWorkerMutex $owns -AcceptedHeartbeat $ping -State $state -ContactUtc $script:lastContact -InputPipe $otaInput -OutputPipe ([Console]::Out)
     if(-not $otaProofSent){throw 'OTA_PROBE_NOT_READY'}
   }
   $loginCommand=$ping.PSObject.Properties['hasSapLoginCommand']
'@
# Pin all operational helpers and mutable flags to the existing environment-specific install, not an OTA slot.
$lf=$lf.Replace('$PSScriptRoot','$agentRuntimeRoot')
$lf=$lf.Replace("Join-Path `$agentRuntimeRoot 'Publish-OtaWorkerStartupProof.ps1'","Join-Path `$PSScriptRoot 'Publish-OtaWorkerStartupProof.ps1'")
$entry=$lf.IndexOf(")`n",[StringComparison]::Ordinal)
if($entry -lt 0){throw 'OTA_PARAM_CONTEXT'}
$entry+=2
$pin=@'
$agentRuntimeRoot=$PSScriptRoot
if($OtaStartupProbe){
 if([string]::IsNullOrWhiteSpace($OtaRuntimeRoot) -or -not [IO.Path]::IsPathFullyQualified($OtaRuntimeRoot) -or $OtaRuntimeRoot.StartsWith('\\')){throw 'OTA_RUNTIME_ROOT'}
 $runtime=Get-Item -LiteralPath $OtaRuntimeRoot -ErrorAction Stop
 if(-not $runtime.PSIsContainer -or ($runtime.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'OTA_RUNTIME_ROOT'}
 $agentRuntimeRoot=$runtime.FullName
}
'@
$lf=$lf.Insert($entry,$pin+"`n")
$tokens=$null;$errors=$null
[void][Management.Automation.Language.Parser]::ParseInput($lf,[ref]$tokens,[ref]$errors)
if($errors.Count -ne 0){throw ('OTA_PATCH_AST: '+$errors[0].Message)}
return $lf
