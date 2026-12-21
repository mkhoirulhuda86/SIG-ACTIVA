#Requires -Version 7.2
[CmdletBinding()]
param([Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$SourceCommit,
 [Parameter(Mandatory)][string]$OutputParent,[string]$PythonExe='python')
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../..')).Path
$head=([string](& git -C $root rev-parse HEAD)).Trim()
if($LASTEXITCODE -or $head -cne $SourceCommit){throw 'OTA_CANDIDATE_COMMIT_MISMATCH'}
$tracked=(& git -C $root status --porcelain --untracked-files=no)
if($LASTEXITCODE -or $tracked){throw 'OTA_CANDIDATE_DIRTY_CHECKOUT'}
$parent=(Get-Item -LiteralPath $OutputParent).FullName
$out=Join-Path $parent 'desktop-agent-candidate'
if(Test-Path -LiteralPath $out){throw 'OTA_CANDIDATE_OUTPUT_EXISTS'}
$payload=& (Join-Path $PSScriptRoot 'Prepare-SettlementParallelPayload.ps1') -OutputParent $parent -RepositoryOnly
$null=New-Item -ItemType Directory -Path $out
$zip=Join-Path $out 'package.zip'
$builder=Join-Path (Split-Path -Parent $PSScriptRoot) 'ota-release.py'
$files=@($payload.Files)
$actual=@(& $PythonExe -B $builder build --root $payload.PayloadRoot --out $zip @files)
if($LASTEXITCODE){throw 'OTA_CANDIDATE_BUILD_FAILED'}
$record=($actual -join [Environment]::NewLine)|ConvertFrom-Json
if($record.files -ne $files.Count -or $record.packageSha256 -cne (Get-FileHash -LiteralPath $zip).Hash.ToLowerInvariant() -or $record.packageBytes -ne (Get-Item -LiteralPath $zip).Length){throw 'OTA_CANDIDATE_BUILD_MISMATCH'}
$entries=@(foreach($path in $files|Sort-Object){
 $blob=([string](& git -C $root rev-parse ($head+':scripts/desktop-agent/'+$path))).Trim()
 if($LASTEXITCODE -or $blob -cnotmatch '^[0-9a-f]{40}$'){throw 'OTA_CANDIDATE_SOURCE_MISSING'}
 [ordered]@{path=$path;gitBlob=$blob;sha256=(Get-FileHash -LiteralPath (Join-Path $payload.PayloadRoot $path)).Hash.ToLowerInvariant()}
})
$document=[ordered]@{schema=1;repository='mkhoirulhuda86/SIG-ACTIVA';sourceCommit=$head;packageSha256=$record.packageSha256;packageBytes=$record.packageBytes;layout='settlement-v2';requiresPublisher=$true;files=$entries}
[IO.File]::WriteAllText((Join-Path $out 'candidate.json'),($document|ConvertTo-Json -Depth 6),[Text.UTF8Encoding]::new($false))
[pscustomobject]@{ArtifactDirectory=$out;Commit=$head;PackageSha256=$record.packageSha256;Paths=$files.Count}
