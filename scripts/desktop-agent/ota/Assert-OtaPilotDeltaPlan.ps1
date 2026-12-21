# Verify the signed delta before a trusted replacement slot can run.
function Assert-OtaProductionDeltaPlan {
 [CmdletBinding()]
 param([hashtable]$Profile,[string]$RuntimeRoot,[string]$Inbox,[string]$PlanId,[string]$VerifiedRunnerSha,[string]$ExpectedManifestHash,[hashtable]$Current,[byte[]]$ManifestBytes)
 if($PlanId -cnotmatch '^[a-f0-9]{64}$' -or $PlanId -cne $ExpectedManifestHash){throw 'OTA_DELTA_SCOPE'}
 $files=@('Run-DesktopAgent.ps1','AgentControlPanel.ps1','Open-AgentPanel.vbs','Run-SettlementActual.ps1','settlement/settlement_actual_adapter.py','settlement/settlement_test_adapter.py')
 $planPath=Get-OtaSafeAbsoluteFile (Join-Path $Inbox ($PlanId+'.delta.json'))
 $sigPath=Get-OtaSafeAbsoluteFile (Join-Path $Inbox ($PlanId+'.delta.sig'))
 if((Get-Item -LiteralPath $planPath).Length -gt 65536 -or (Get-Item -LiteralPath $sigPath).Length -gt 1024){throw 'OTA_DELTA_BOUNDS'}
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
 $d=$enc.GetString($plan)|ConvertFrom-Json -AsHashtable
 if($d.channel -cne $Profile.ExpectedChannel -or $d.manifestSha256 -cne $ExpectedManifestHash -or $d.baseManagedRunnerSha256 -cne $Current.runnerSha256 -or $d.targetRunnerSha256 -cne $VerifiedRunnerSha){throw 'OTA_DELTA_RELEASE_MISMATCH'}
 $runner='Run-DesktopAgent.ps1'
 $settlementPaths=@($runner,'Run-SettlementActual.ps1','settlement/settlement_actual_adapter.py','settlement/settlement_test_adapter.py','settlement/settlement_koc4_parallel.py')
 $expectedPaths=if($d.schemaVersion -eq 1){@($runner)}elseif($d.schemaVersion -eq 2){$settlementPaths}elseif($d.schemaVersion -eq 3){$null}else{throw 'OTA_DELTA_SCHEMA'}
 $manifestPaths=[Collections.Generic.Dictionary[string,string]]::new([StringComparer]::Ordinal)
 foreach($entry in $currentManifest.files){
  if((($d.schemaVersion -ne 3 -and $entry.path -cnotin $expectedPaths) -or ($d.schemaVersion -eq 3 -and -not (Test-OtaApplicationPath $entry.path))) -or $entry.sha256 -cnotmatch '^[a-f0-9]{64}$'){throw 'OTA_DELTA_FILE_SCOPE'}
  if(-not $manifestPaths.TryAdd([string]$entry.path,[string]$entry.sha256)){throw 'OTA_DELTA_DUPLICATE_PATH'}
 }
 if(($d.schemaVersion -ne 3 -and $manifestPaths.Count -ne @($expectedPaths).Count) -or -not $manifestPaths.ContainsKey($runner) -or $manifestPaths[$runner] -cne $VerifiedRunnerSha){throw 'OTA_DELTA_FILE_SCOPE'}
 if($d.schemaVersion -in 2,3){
  if($d.targetFiles -isnot [System.Collections.IDictionary] -or $d.targetFiles.Count -ne $manifestPaths.Count){throw 'OTA_DELTA_TARGET_FILES'}
  foreach($name in $d.targetFiles.Keys){
   if(-not $manifestPaths.ContainsKey([string]$name) -or $d.targetFiles[$name] -cne $manifestPaths[$name]){throw 'OTA_DELTA_TARGET_FILES'}
  }
 }
 if($d.schemaVersion -eq 3){
  # The previous signed manifest is pinned by activation state. Keep every
  # prior application file unless the publisher explicitly retires it.
  if($Current.manifestSha256 -cnotmatch '^[a-f0-9]{64}$' -or $d.baseManifestSha256 -cne $Current.manifestSha256){throw 'OTA_DELTA_BASE_MANIFEST'}
  $oldPath=Get-OtaSafeAbsoluteFile (Join-Path ([string]$Profile.Root) ('verified-manifests/'+$Current.manifestSha256+'/manifest.json'))
  if((Get-Item -LiteralPath $oldPath).Length -gt 65536){throw 'OTA_DELTA_BASE_MANIFEST'}
  $oldBytes=[IO.File]::ReadAllBytes($oldPath)
  if([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($oldBytes)).ToLowerInvariant() -cne $Current.manifestSha256){throw 'OTA_DELTA_BASE_MANIFEST'}
  $oldManifest=$enc.GetString($oldBytes)|ConvertFrom-Json -AsHashtable
  if($oldManifest.channel -cne $Profile.ExpectedChannel -or $oldManifest.sequence -ne $Current.sequence){throw 'OTA_DELTA_BASE_MANIFEST'}
  $oldNames=[Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
  foreach($entry in $oldManifest.files){if(-not $oldNames.Add([string]$entry.path)){throw 'OTA_DELTA_BASE_MANIFEST'}}
  if(-not $oldNames.Contains($runner) -or $d.removedFiles -isnot [array]){throw 'OTA_DELTA_REMOVAL_SCOPE'}
  $removed=[Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
  foreach($name in $d.removedFiles){
   if($name -isnot [string] -or -not $oldNames.Contains($name) -or $name -ceq $runner -or $manifestPaths.ContainsKey($name) -or -not $removed.Add($name)){throw 'OTA_DELTA_REMOVAL_SCOPE'}
  }
  foreach($oldName in $oldNames){
   if(-not $manifestPaths.ContainsKey($oldName) -and -not $removed.Contains($oldName)){throw 'OTA_DELTA_UNDECLARED_REMOVAL'}
  }
 }
 if($d.runtimeBefore -isnot [System.Collections.IDictionary] -or $d.runtimeBefore.Count -ne $files.Count){throw 'OTA_DELTA_BASELINE_INCOMPLETE'}
 foreach($name in $files){
  $digest=$d.runtimeBefore[$name]
  if($digest -cnotmatch '^[a-f0-9]{64}$'){throw 'OTA_DELTA_BASELINE_INCOMPLETE'}
  $path=Get-OtaSafeAbsoluteFile (Join-Path $RuntimeRoot $name)
  if((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant() -cne $digest){throw 'OTA_DELTA_BASELINE_DRIFT'}
 }
 if(($d.schemaVersion -ne 3 -and $Current.runnerSha256 -ceq $VerifiedRunnerSha) -or $Current.manifestSha256 -ceq $ExpectedManifestHash){throw 'OTA_DELTA_NO_CHANGE'}
}
