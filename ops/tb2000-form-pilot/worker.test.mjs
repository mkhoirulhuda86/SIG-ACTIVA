import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const read=await readFile(new URL('../../scripts/desktop-agent/Run-DesktopAgent.ps1',import.meta.url),'utf8');
const route=await readFile(new URL('../../app/api/desktop-agent/route.ts',import.meta.url),'utf8');
const queue=await readFile(new URL('../../lib/cost-structure/agent/tb-queue.ts',import.meta.url),'utf8');

test('staged worker requires explicit opt-in, exact catalog hash, exact approved scope and pinned engines',()=>{
 assert.match(read,/if\(\$Tb2000AdjustmentStaging\)\{[\s\S]*?-cne \$Tb2000StagingCatalogSha256/);
 assert.match(read,/\$tbConfig\.stagingOrigin -cne \$uri\.AbsoluteUri/);
 assert.match(read,/\$tbConfig\.stagingProject -cne 'hrphqahroytajufkfkxg'/);
 assert.match(read,/Where-Object \{\s*\$_\.fiscalYear -eq \$tb2000FormScope\.fiscalYear -and \$_\.fiscalPeriod -eq \$tb2000FormScope\.fiscalPeriod/);
 assert.match(read,/if\(\$Tb2000AdjustmentStaging -and \$tbCompactCapable\)\{\s*\$payload\.tbFormResumeCapable=\$true\s*\$payload\.tb2000AdjustOnlyResumeCapable=\$true\s*\$payload\.tb2000FormRetryCapable=\$true\s*\$payload\.tbFormResumeSupportedPeriods=@\(\$tb2000FormScope\)/);
 assert.match(read,/if\(\$Tb2000AdjustmentStaging -and \(Get-FileHash -LiteralPath \$tba[\s\S]*?\$tbConfig\.adapterSha256\)\{throw 'INVALID_OUTPUT'\}/);
 assert.match(read,/if\(\$Tb2000AdjustmentStaging -and \(Get-FileHash -LiteralPath \$engineEntry[\s\S]*?\$tbConfig\.engineSha256\)\{throw 'INVALID_OUTPUT'\}/);
});

test('same original capture checkpoints; resume verifies job/scope/SHA without calling SAP adapter',()=>{
 const flow=read.slice(read.indexOf('$stageProof=$null'),read.indexOf("$packet=Join-Path $jobDir 'cost-package.json'"));
 const resume=flow.slice(flow.indexOf("if($stagePhase -ceq 'FORM_RESUME')"),flow.indexOf('}elseif($null -ne $revision)'));
 assert.match(resume,/Assert-Tb2000OwnerFile \$out/);
 assert.match(resume,/Assert-Tb2000OwnerFile \$requestPath/);
 assert.match(resume,/\$resume\.jobId -cne \[string\]\$job\.id/);
 assert.match(resume,/\$captured\.fiscalPeriod -ne \$tbScope\.fiscalPeriod/);
 assert.match(resume,/Get-FileHash -LiteralPath \$out[\s\S]*?\$resume\.sourceSha256/);
 assert.doesNotMatch(resume,/Get-SapReadiness|Start-Process/);
 assert.match(flow,/captureForForm[\s\S]*?sourceSha256=\$capturedHash[\s\S]*?WAITING_FORM[\s\S]*?continue/);
 assert.match(read,/if\(\$null -eq \$revision -and \$stagePhase -cne 'FORM_RESUME'\)\{\s*\$state=Get-SapReadiness/);
 assert.match(read,/\$uploadRequest\.inputsSha256=\$stageProof/);
 assert.match(read,/\$complete\.inputsSha256=\$result\.inputsSha256/);
});

test('offline poll has its own claim restriction and the staging archive target is pinned',()=>{
 assert.match(read,/tb2000ResumeOnly=\$true/);
 assert.match(route,/if\(resume2000Only&&!form2000Setup\)throw/);
 assert.match(queue,/AND \(NOT \$\{resume2000Only\} OR \("companyCode"='2000' AND "compactPlan"->'needsForm'='true'::jsonb AND summary \? 'formResume'\)\)/);
 assert.match(read,/\$bucket=if\(\$Tb2000AdjustmentStaging\)\{'cost-tb-workbooks-staging'\}/);
 assert.match(read,/\$hostName=if\(\$Tb2000AdjustmentStaging\)\{'hrphqahroytajufkfkxg\.supabase\.co'\}/);
 assert.match(read,/\$upload\.Authority -cne \$hostName[\s\S]*?\$upload\.AbsolutePath -cne \$expected/);
});

test('the lightweight loader and the sibling executable are pinned before staging work',()=>{
 assert.match(read,/function Assert-Tb2000EngineExecutable[\s\S]*?'build-cost-structure-executable\.cjs'[\s\S]*?Get-FileHash -LiteralPath \$binary\.FullName -Algorithm SHA256/);
 assert.equal(read.match(/Assert-Tb2000EngineExecutable \$engineEntry \(\[string\]\$tbConfig\.engineExecutableSha256\)/g)?.length,2);
});

test('instance shareable link exchanges only for the exact staged Preview session',()=>{
 assert.match(read,/if\(\$Tb2000AdjustmentStaging -and \$PreviewBypassFile\)\{[\s\S]*?\$uri\.GetLeftPart\(\[UriPartial\]::Authority\)\+'\/login\?_vercel_share='\+\[uri\]::EscapeDataString\(\$bypass\)/);
 assert.match(read,/Invoke-WebRequest -Uri \$loginUri -WebSession \$previewSession -MaximumRedirection 0/);
 assert.match(read,/\$headers\.Remove\('x-vercel-protection-bypass'\)/);
 assert.match(read,/if\(\$null -ne \$previewSession\)\{\$opt\.WebSession=\$previewSession\}/);
});

test('retry claim requires the supported worker and a digest-bound preserved form',()=>{
 assert.match(route,/form2000Setup&&b\.tb2000FormRetryCapable===true/);
 assert.match(queue,/form2000RetryCapable.*summary \? 'formRetry'/);
 assert.match(queue,/audit\.inputsSha256!==restored\.inputsSha256/);
 assert.match(queue,/audit\.sourceSha256!==restored\.sourceSha256/);
 assert.match(read,/\$prior=Assert-Tb2000OwnerFile \$masterPath/);
 assert.match(read,/cost-package\.json.*cost-revision\.xlsx/);
 assert.match(read,/compact-master-repair-1\.json[\s\S]*?FileMode\]::CreateNew/);
});

test('the builder rechecks the before and after mapping fingerprints and the unchanged form',async()=>{
 const engine=await readFile(new URL('../../scripts/desktop-agent/Build-CostStructurePackage.ts',import.meta.url),'utf8');
 assert.match(engine,/lstat\(priorPath\)/);
 assert.match(engine,/inputDigest\(prior\.formResume\)!==retry\.inputsSha256/);
 assert.match(engine,/inputDigest\(formResume\)!==retry\.inputsSha256/);
 assert.match(engine,/desktopMasterHashes\(prior\)\.mappingSha256!==retry\.beforeMappingSha256/);
 assert.match(engine,/desktopMasterHashes\(manifest\.desktopMaster\)\.mappingSha256!==retry\.mappingSha256/);
});
