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
  if($schema -in 2,3){$p.targetFiles=@{}+$fixture.hashes}
  if($schema -eq 3){$p.baseManifestSha256=$old.manifestSha256;$p.removedFiles=@()}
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
 $unexpected=Fixture ($files+@('ota/local-token.txt')) 'unexpected'
 $argsForVerify=@{}+$unexpected.args; $argsForVerify.LocalStagingRoot=$staging
 Reject {Test-DesktopAgentOtaPackage @argsForVerify} 'INVALID_MANIFEST_ENTRY'
 $baseManifest=Bytes @{channel='production';sequence=$old.sequence;files=@(foreach($name in $files){@{path=$name}})}
 $old.manifestSha256=Hex $baseManifest
 $profile.Root=Join-Path $root 'state'
 $prior=Join-Path $profile.Root ('verified-manifests/'+$old.manifestSha256)
 $null=New-Item -ItemType Directory -Path $prior -Force
 [IO.File]::WriteAllBytes((Join-Path $prior 'manifest.json'),$baseManifest)
 $hpp=Fixture ($files+@('hpp/HppManagedScript.ps1','hpp/Run-HppEngine.ps1','hpp/COOIS_COGM.vbs','hpp/CKM3N_Worker.vbs','hpp/ckm3n_parallel.py')) 'hpp'
 RunPlan $hpp (Plan $hpp 3)
 Check $true 'exact signed HPP plan accepted'
 Reject {RunPlan $hpp (Plan $hpp 2)} 'OTA_DELTA_FILE_SCOPE'
 RunPlan $full (Plan $full 3)
 $badHpp=Plan $hpp 3; $badHpp.targetFiles['hpp/ckm3n_parallel.py']='f'*64
 Reject {RunPlan $hpp $badHpp} 'OTA_DELTA_TARGET_FILES'
 $argsForVerify=@{}+$hpp.args; $argsForVerify.LocalStagingRoot=$staging
 $verifiedHpp=Test-DesktopAgentOtaPackage @argsForVerify
 Check ($verifiedHpp.status -eq 'STAGED' -and (Test-Path -LiteralPath (Join-Path $verifiedHpp.path 'hpp/ckm3n_parallel.py'))) 'HPP ZIP verified and staged'
 $generic=Fixture ($files+@('reporting/new-export.py','reporting/templates/report.html')) 'generic'
 RunPlan $generic (Plan $generic 3)
 $genericVerify=@{}+$generic.args; $genericVerify.LocalStagingRoot=$staging
 $g=Test-DesktopAgentOtaPackage @genericVerify
 Check ($g.status -eq 'STAGED' -and (Test-Path -LiteralPath (Join-Path $g.path 'reporting/new-export.py'))) 'new module accepted without an updater schema change'
 $explicit=Fixture @('Run-DesktopAgent.ps1','reporting/new-export.py') 'explicit-removal'
 Reject {RunPlan $explicit (Plan $explicit 3)} 'OTA_DELTA_UNDECLARED_REMOVAL'
 $retire=Plan $explicit 3; $retire.removedFiles=@($files|Where-Object {$_ -cne 'Run-DesktopAgent.ps1'})
 RunPlan $explicit $retire
 Check $true 'signed explicit removal accepted'
 $retire.removedFiles+=@('Run-DesktopAgent.ps1')
 Reject {RunPlan $explicit $retire} 'OTA_DELTA_REMOVAL_SCOPE'
 foreach($pair in @(
     @{tag='traversal';names=@('Run-DesktopAgent.ps1','../outside.ps1')},
     @{tag='case-collision';names=@('Run-DesktopAgent.ps1','Lib/file.py','lib/FILE.py')},
     @{tag='parent-file';names=@('Run-DesktopAgent.ps1','reports','reports/file.py')},
     @{tag='device-name';names=@('Run-DesktopAgent.ps1','reports/AUX.txt')},
     @{tag='credential';names=@('Run-DesktopAgent.ps1','reports/sap-profile.json')}
  )){
  $f=Fixture $pair.names $pair.tag
  $verifyBad=@{}+$f.args;$verifyBad.LocalStagingRoot=$staging
  Reject {Test-DesktopAgentOtaPackage @verifyBad} 'INVALID_MANIFEST_ENTRY'
 }
 . (Join-Path $PSScriptRoot 'Get-DesktopAgentOtaBootObservation.ps1')
 $boot=Join-Path $root 'generic-boot'
 $bootSlot='22222222222222222222222222222222'
 $bootRunner=Join-Path $boot ('slots/'+$bootSlot+'/Run-DesktopAgent.ps1')
 $bootDir=Split-Path -Parent $bootRunner
 $null=New-Item -Path $bootDir -ItemType Directory -Force
 foreach($e in $generic.manifest.files){
  $file=Join-Path $bootDir $e.path
  $null=New-Item -Path (Split-Path -Parent $file) -ItemType Directory -Force
  Copy-Item -LiteralPath (Join-Path $g.path $e.path) -Destination $file
 }
 $bootState=@{slot=$bootSlot;version=$generic.manifest.version;sequence=$generic.manifest.sequence;packageSha256=$generic.manifest.packageSha256;manifestSha256=$generic.args.ExpectedManifestSha256;runnerSha256=$generic.hashes['Run-DesktopAgent.ps1']}
 Write-OtaState (Join-Path $boot 'current.json') $bootState
 $bm=Join-Path $boot 'manifest.json';$bs=Join-Path $boot 'manifest.sig'
 [IO.File]::WriteAllBytes($bm,$generic.args.ManifestBytes);[IO.File]::WriteAllBytes($bs,$generic.args.SignatureBytes)
 $observe=@{RunnerPath=$bootRunner;StateRoot=$boot;ManifestPath=$bm;SignaturePath=$bs;PublisherModulus=$profile.PublisherModulus;PublisherExponent=$profile.PublisherExponent}
 $observeBoot=New-DesktopAgentOtaBootObservation @observe
 Check ($null -ne (& $observeBoot @{})) 'boot verifies all manifest files including new modules'
 [IO.File]::AppendAllText((Join-Path $bootDir 'reporting/new-export.py'),'changed after staging')
 Reject {New-DesktopAgentOtaBootObservation @observe} 'OTA_OBSERVATION_PAYLOAD_HASH'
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
