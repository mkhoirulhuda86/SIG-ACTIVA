# Candidate only. Fixed production pilot scope: only the verified runner may change.
function Assert-OtaProductionDeltaPlan {
 [CmdletBinding()]
 param([hashtable]$Profile,[string]$RuntimeRoot,[string]$Inbox,[string]$SpoolId,[string]$VerifiedRunnerSha,[string]$ExpectedManifestHash,[hashtable]$Current,[byte[]]$ManifestBytes)
 if($SpoolId -cnotmatch '^[a-f0-9]{32}$'){throw 'OTA_DELTA_SCOPE'}
 $files=@('Run-DesktopAgent.ps1','AgentControlPanel.ps1','Open-AgentPanel.vbs','Run-SettlementActual.ps1','settlement/settlement_actual_adapter.py','settlement/settlement_test_adapter.py')
 $planPath=Get-OtaSafeAbsoluteFile (Join-Path $Inbox ($SpoolId+'.delta.json'))
 $sigPath=Get-OtaSafeAbsoluteFile (Join-Path $Inbox ($SpoolId+'.delta.sig'))
 if((Get-Item -LiteralPath $planPath).Length -gt 16384 -or (Get-Item -LiteralPath $sigPath).Length -gt 1024){throw 'OTA_DELTA_BOUNDS'}
 $plan=[IO.File]::ReadAllBytes($planPath)
 $sig=[IO.File]::ReadAllBytes($sigPath)
 $rsa=[Security.Cryptography.RSA]::Create()
 try {
  $key=[Security.Cryptography.RSAParameters]::new()
  $key.Modulus=[Convert]::FromBase64String($Profile.PublisherModulus)
  $key.Exponent=[Convert]::FromBase64String($Profile.PublisherExponent)
  $rsa.ImportParameters($key)
  if($rsa.KeySize -lt 3072 -or -not $rsa.VerifyData($plan,$sig,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)){throw 'OTA_DELTA_SIGNATURE'}
 }finally{$rsa.Dispose()}
 $enc=[Text.UTF8Encoding]::new($false,$true)
 $currentManifest=$enc.GetString($ManifestBytes)|ConvertFrom-Json -AsHashtable
 if(@($currentManifest.files).Count -ne 1 -or $currentManifest.files[0].path -cne 'Run-DesktopAgent.ps1' -or $currentManifest.files[0].sha256 -cne $VerifiedRunnerSha){throw 'OTA_DELTA_RUNNER_ONLY'}
 $d=$enc.GetString($plan)|ConvertFrom-Json -AsHashtable
 if($d.schemaVersion -ne 1 -or $d.channel -cne $Profile.ExpectedChannel -or $d.manifestSha256 -cne $ExpectedManifestHash -or $d.baseManagedRunnerSha256 -cne $Current.runnerSha256 -or $d.targetRunnerSha256 -cne $VerifiedRunnerSha){throw 'OTA_DELTA_RELEASE_MISMATCH'}
 if($d.runtimeBefore -isnot [System.Collections.IDictionary] -or $d.runtimeBefore.Count -ne $files.Count){throw 'OTA_DELTA_BASELINE_INCOMPLETE'}
 foreach($name in $files){
  $digest=$d.runtimeBefore[$name]
  if($digest -cnotmatch '^[a-f0-9]{64}$'){throw 'OTA_DELTA_BASELINE_INCOMPLETE'}
  $path=Get-OtaSafeAbsoluteFile (Join-Path $RuntimeRoot $name)
  if((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant() -cne $digest){throw 'OTA_DELTA_BASELINE_DRIFT'}
 }
 if($Current.runnerSha256 -ceq $VerifiedRunnerSha){throw 'OTA_DELTA_NO_CHANGE'}
}
