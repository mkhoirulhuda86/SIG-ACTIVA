#Requires -Version 7.2
[CmdletBinding()]
param([string]$ActivationScript=(Join-Path $PSScriptRoot 'Invoke-DesktopAgentActivation.ps1'))
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'NativeLauncher.ps1')
. $ActivationScript
. (Join-Path $PSScriptRoot 'Verify-DesktopAgentPackage.ps1')
. (Join-Path $PSScriptRoot 'Assert-OtaPilotDeltaPlan.ps1')
$root=Join-Path ([IO.Path]::GetTempPath()) ('sig-ota-multifile-fixture-'+[guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $root
$root=(Get-Item -LiteralPath $root).FullName
$rsa=[Security.Cryptography.RSA]::Create(3072)
try {
 function Bytes($value){,[Text.Encoding]::UTF8.GetBytes(($value | ConvertTo-Json -Depth 12 -Compress))}
 function Hex([byte[]]$b){[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($b)).ToLowerInvariant()}
 function Sign([byte[]]$b){,$rsa.SignData($b,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)}
 function HashFile($path){(Get-FileHash -LiteralPath $path).Hash.ToLowerInvariant()}
 function Check($condition,$label){if(-not $condition){throw $label}; "PASS $label"}
 function Reject([scriptblock]$Run,[string]$Code){
  $actual=$null
  try{& $Run | Out-Null}catch{$actual=$_.Exception.Message}
  Check ($actual -eq $Code) $Code
 }
 $key=$rsa.ExportParameters($false)
 $profile=@{PublisherModulus=[Convert]::ToBase64String($key.Modulus);PublisherExponent=[Convert]::ToBase64String($key.Exponent);ExpectedChannel='production'}
 $protected=@('Run-DesktopAgent.ps1','AgentControlPanel.ps1','Open-AgentPanel.vbs','Run-SettlementActual.ps1','settlement/settlement_actual_adapter.py','settlement/settlement_test_adapter.py')
 $files=@('Run-DesktopAgent.ps1','Run-SettlementActual.ps1','settlement/settlement_actual_adapter.py','settlement/settlement_test_adapter.py','settlement/settlement_koc4_parallel.py')
 $runtime=Join-Path $root 'runtime'
 $inbox=Join-Path $root 'plans'
 $null=New-Item -ItemType Directory -Path (Join-Path $runtime 'settlement'),$inbox
 $protectedHashes=@{}
 foreach($p in $protected){
  $f=Join-Path $runtime $p
  [IO.File]::WriteAllText($f,"protected fixture: $p")
  $protectedHashes[$p]=HashFile $f
 }
 $old=@{slot='11111111111111111111111111111111';version='1.0.8';sequence=9;manifestSha256=('1'*64);packageSha256=('2'*64);runnerSha256=$protectedHashes['Run-DesktopAgent.ps1']}
 function Fixture([string[]]$Names,[string]$Tag){
  $zip=Join-Path $root "$Tag.zip"
  $items=@(foreach($n in $Names){$content=[Text.Encoding]::UTF8.GetBytes("fixture $n"); @{path=$n;sha256=(Hex $content);bytes=$content.Length}})
  $za=[IO.Compression.ZipFile]::Open($zip,[IO.Compression.ZipArchiveMode]::Create)
  try {foreach($item in $items){
   $f=$za.CreateEntry($item.path).Open()
   try{$f.Write([Text.Encoding]::UTF8.GetBytes("fixture $($item.path)"))}finally{$f.Dispose()}
  }}finally{$za.Dispose()}
  $rel=[guid]::NewGuid()
  $m=@{schemaVersion=1;platform='windows';architecture='x64';channel='production';releaseId=$rel.ToString();version='1.0.10';sequence=10;notBefore=[DateTime]::UtcNow.AddMinutes(-3).ToString("yyyy-MM-dd'T'HH:mm:ss'Z'");expiresAt=[DateTime]::UtcNow.AddHours(1).ToString("yyyy-MM-dd'T'HH:mm:ss'Z'");packageSha256=(HashFile $zip);packageBytes=(Get-Item -LiteralPath $zip).Length;files=$items}
  $raw=Bytes $m
  $arg=@{ManifestBytes=$raw;SignatureBytes=(Sign $raw);LocalTrustedKeyModulusBase64=$profile.PublisherModulus;LocalTrustedKeyExponentBase64=$profile.PublisherExponent;ExpectedReleaseId=$rel;ExpectedSequence=10;LastInstalledSequence=9;ExpectedVersion='1.0.10';ExpectedManifestSha256=(Hex $raw);LocalPackagePath=$zip;ExpectedChannel='production'}
  $digests=@{}; foreach($item in $items){$digests[$item.path]=$item.sha256}
  @{args=$arg;manifest=$m;hashes=$digests}
 }
 function Plan($fixture,[int]$schema){
  $a=$fixture.args
  $p=@{schemaVersion=$schema;channel='production';manifestSha256=$a.ExpectedManifestSha256;baseManagedRunnerSha256=$old.runnerSha256;targetRunnerSha256=$fixture.hashes['Run-DesktopAgent.ps1'];runtimeBefore=$protectedHashes}
  if($schema -in @(2,3)){$p.targetFiles=@{}+$fixture.hashes}
  $p
 }
 function RunPlan($fixture,$plan,[switch]$BadSignature){
  $a=$fixture.args;$id=$a.ExpectedManifestSha256;$raw=Bytes $plan
  [IO.File]::WriteAllBytes((Join-Path $inbox "$id.delta.json"),$raw)
  $sig=Sign $raw
  if($BadSignature){$sig[0]=$sig[0] -bxor 1}
  [IO.File]::WriteAllBytes((Join-Path $inbox "$id.delta.sig"),$sig)
  Assert-OtaProductionDeltaPlan -Profile $profile -RuntimeRoot $runtime -Inbox $inbox -PlanId $id -VerifiedRunnerSha $fixture.hashes['Run-DesktopAgent.ps1'] -ExpectedManifestHash $id -Current $old -ManifestBytes $a.ManifestBytes
 }
 $full=Fixture $files 'valid'
 RunPlan $full (Plan $full 2)
 Check $true 'valid signed five-file plan'
 $legacy=Fixture @('Run-DesktopAgent.ps1') 'legacy'
 RunPlan $legacy (Plan $legacy 1)
 Check $true 'legacy one-file plan still accepted'
 Reject {RunPlan $legacy (Plan $legacy 2)} 'OTA_DELTA_FILE_SCOPE'
 Reject {RunPlan $full (Plan $full 1)} 'OTA_DELTA_FILE_SCOPE'
 Reject {RunPlan $full (Plan $full 2) -BadSignature} 'OTA_DELTA_SIGNATURE'
 $badPlan=Plan $full 2; $badPlan.targetFiles['Run-SettlementActual.ps1']='f'*64
 Reject {RunPlan $full $badPlan} 'OTA_DELTA_TARGET_FILES'
 $protectedFile=Join-Path $runtime 'AgentControlPanel.ps1'
 $prior=[IO.File]::ReadAllBytes($protectedFile)
 [IO.File]::WriteAllText($protectedFile,'drift')
 Reject {RunPlan $full (Plan $full 2)} 'OTA_DELTA_BASELINE_DRIFT'
 [IO.File]::WriteAllBytes($protectedFile,$prior)
 $staging=Join-Path $root 'verify'
 $null=New-Item -ItemType Directory -Path $staging
 $argsForVerify=@{}+$full.args; $argsForVerify.LocalStagingRoot=$staging
 $verified=Test-DesktopAgentOtaPackage @argsForVerify
 Check ($verified.status -eq 'STAGED' -and (Test-Path -LiteralPath (Join-Path $verified.path 'settlement/settlement_koc4_parallel.py'))) 'five-file ZIP verified and staged'
 $shared=@(Get-Content -LiteralPath (Join-Path $PSScriptRoot 'shared-session-files.json') -Raw|ConvertFrom-Json)
 $priorShared=@(Get-Content -LiteralPath (Join-Path $PSScriptRoot 'shared-session-legacy-files.json') -Raw|ConvertFrom-Json)
 $prior3=Fixture $priorShared 'legacy-shared-v3'
 RunPlan $prior3 (Plan $prior3 3)
 $argsForVerify=@{}+$prior3.args; $argsForVerify.LocalStagingRoot=$staging
 Check ((Test-DesktopAgentOtaPackage @argsForVerify).status -eq 'STAGED') 'legacy 20-file v3 still accepted'
 $mixed=Fixture ($priorShared+@('tb-live/Run-ManagedTbLiveAdapter.ps1')) 'mixed-shared'
 $argsForVerify=@{}+$mixed.args; $argsForVerify.LocalStagingRoot=$staging
 Reject {Test-DesktopAgentOtaPackage @argsForVerify} 'OTA_SHARED_LAYOUT_INCOMPLETE'
 Reject {RunPlan $mixed (Plan $mixed 3)} 'OTA_DELTA_FILE_SCOPE'
 $v3=Fixture $shared 'shared-v3'
 RunPlan $v3 (Plan $v3 3)
 Check $true 'valid signed complete shared session plan'
 $argsForVerify=@{}+$v3.args; $argsForVerify.LocalStagingRoot=$staging
 $verified3=Test-DesktopAgentOtaPackage @argsForVerify
 Check ($verified3.status -eq 'STAGED' -and (Test-Path -LiteralPath (Join-Path $verified3.path 'hpp/HppManagedScript.ps1')) -and (Test-Path -LiteralPath (Join-Path $verified3.path 'Ensure-LegacyTbSapSession.ps1'))) 'complete signed v3 ZIP verified'
 $partial=Fixture @($shared | Where-Object {$_ -cne 'SapSessionGate.vbs'}) 'shared-partial'
 $argsForVerify=@{}+$partial.args; $argsForVerify.LocalStagingRoot=$staging
 Reject {Test-DesktopAgentOtaPackage @argsForVerify} 'OTA_SHARED_LAYOUT_INCOMPLETE'
 Reject {RunPlan $partial (Plan $partial 3)} 'OTA_DELTA_FILE_SCOPE'
 Reject {RunPlan $v3 (Plan $v3 2)} 'OTA_DELTA_FILE_SCOPE'
 $tamper=Plan $v3 3; $tamper.targetFiles['Shared-SapLease.ps1']='f'*64
 Reject {RunPlan $v3 $tamper} 'OTA_DELTA_TARGET_FILES'
 $unexpected=Fixture ($files+@('unexpected.py')) 'unexpected'
 $argsForVerify=@{}+$unexpected.args; $argsForVerify.LocalStagingRoot=$staging
 Reject {Test-DesktopAgentOtaPackage @argsForVerify} 'INVALID_MANIFEST_ENTRY'
 $offline=Join-Path $root 'simulated-activation'
 $oldPath=Join-Path $offline "slots/$($old.slot)"
 $null=New-Item -ItemType Directory -Path $oldPath
 [IO.File]::WriteAllText((Join-Path $oldPath 'Run-DesktopAgent.ps1'),'old runner marker')
 Write-OtaState (Join-Path $offline 'current.json') $old
 $script:stops=0
 $activate=@{
  LocalStateRoot=$offline;PackageVerifierArguments=$full.args
  AcquireLocalIdleReservation={ [IO.MemoryStream]::new() }
  StopLocal={ $script:stops++; $true }
  LaunchLocal={param($path,$slot,$challenge) @{ready=($slot.sequence -eq 9);version=$slot.version;manifestSha256=$slot.manifestSha256;challenge=$challenge} }
  CheckLocal={param($instance) $instance }
 }
 $result=Invoke-DesktopAgentOtaActivation @activate
 $restored=Read-OtaState (Join-Path $offline 'current.json')
 Check ($result.status -eq 'ROLLED_BACK' -and $restored.slot -eq $old.slot -and $script:stops -eq 2) 'failed candidate start restores prior slot'
 foreach($relative in $protected){
  if((HashFile (Join-Path $runtime $relative)) -cne $protectedHashes[$relative]){throw 'Protected file unexpectedly changed'}
 }
 Check $true 'all six external runtime files untouched'
 # Fixture builds a real runner with the production startup hash gate but no SAP/network code.
 $sourceSlot=Join-Path $root 'runner-source'
 $null=New-Item -ItemType Directory -Path $sourceSlot
 $fakeRunner=Join-Path $sourceSlot 'Run-DesktopAgent.ps1'
 $fake=@(
  'Set-StrictMode -Version Latest',
  '$agentRuntimeRoot=$PSScriptRoot',
  '$null=(Join-Path $agentRuntimeRoot ''Run-SettlementActual.ps1'')',
  '"FIXTURE_REACHED"'
 ) -join [char]10
 [IO.File]::WriteAllText($fakeRunner,$fake)
 $p=& (Join-Path $PSScriptRoot 'Prepare-SettlementParallelPayload.ps1') -VerifiedSlot $sourceSlot -OutputParent $root -ExpectedRunnerSha256 (HashFile $fakeRunner)
 $target=Join-Path $p.PayloadRoot 'Run-DesktopAgent.ps1'
 Check ((& $target) -ceq 'FIXTURE_REACHED') 'startup accepts the exact matching companion modules'
 [IO.File]::AppendAllText((Join-Path $p.PayloadRoot 'settlement/settlement_koc4_parallel.py'),"# modified fixture")
 Reject {& $target} 'OTA_SETTLEMENT_PAYLOAD_INTEGRITY'

}finally{$rsa.Dispose()}
