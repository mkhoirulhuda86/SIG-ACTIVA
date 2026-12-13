/** Internal local entry point; resolved inputs come from the allowlisted SAP adapter, never from an arbitrary remote command. */
import { lstat, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { Prisma } from '@prisma/client';
import * as XLSX from 'xlsx';
import { computeDesktopCostPackage, verifyDesktopCostPackage, type ResolvedEngineInput, type CompactAuditRow } from '../../lib/cost-structure/agent/compact-engine';

import { parseWorkbook } from '../../lib/cost-structure/parsers/workbook-desktop';
import { matchesNativeTbFiscalScope } from '../../lib/cost-structure/agent/tb-workbook-period';
import { calculateLocalTbWorkbook, desktopMasterHashes } from '../../lib/cost-structure/agent/desktop-workbook';
import {buildRevisedWorkbook} from '../../lib/cost-structure/agent/revised-workbook';
import {partitionEmbedded7000Adjustments} from '../../lib/cost-structure/agent/workbook-embedded-adjustments';
import {normalizeWorkbookAuditValue} from '../../lib/cost-structure/agent/workbook-audit-value';
import {validateTb7000ScopedArchive} from '../../lib/cost-structure/agent/tb7000-scoped-rendered';
import { parseTbJobScope } from '../../lib/cost-structure/agent/tb-protocol';

const auditCodes = new Set(['AUDIT_SI','AUDIT_GHOPO','AUDIT_DERIV']);

function wireDecimal(value: unknown) {
  if (typeof value !== 'string' || !/^-?\d{1,18}(?:\.\d{1,8})?$/.test(value)) {
    throw new Error('Resolved amounts must be exact decimal strings.');
  }
  return new Prisma.Decimal(value);
}
function hydrateAmounts(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(hydrateAmounts);
  if (!x || typeof x !== 'object') return x;
  return Object.fromEntries(Object.entries(x).map(([k, v]) => [
    k, ['amount', 'rincianAdumTotal', 'rincianPasarTotal', 'derivativeDetailTotal',
      'derivativeControlTotal', 'derivativeSiTotal'].includes(k) ? wireDecimal(v)
      : k === 'sourceReference' ? v : hydrateAmounts(v),
  ]));
}
async function main() {
  const [manifestPath, outPath, workbookPath, extra] = process.argv.slice(2);
  if (!manifestPath || !outPath || extra) throw new Error('Usage: Build-CostStructurePackage <resolved.json> <existing-job-output-dir> [local-workbook.xlsx]');
  const source = resolve(manifestPath), out = resolve(outPath);
  const [inputStat, outStat] = await Promise.all([stat(source), stat(out)]);
  if (!inputStat.isFile() || inputStat.size > 160 * 1024 * 1024 || !outStat.isDirectory()) {
    throw new Error('Invalid resolved manifest or job output directory.');
  }
  const manifest = JSON.parse((await readFile(source, 'utf8')).replace(/^\uFEFF/, ''));
  if (manifest?.desktopMaster) {
    if (!workbookPath) throw new Error('Desktop master mode requires the local SAP workbook.');
    const raw=resolve(workbookPath), rawStat=await stat(raw);
    if(!rawStat.isFile()||rawStat.size>50*1024*1024)throw new Error('Local workbook exceeds input contract.');
    const bytes=await readFile(raw);
    const {workbookRevision,scope,needsForm,formResume,scopedForm}=manifest.desktopMaster;
    const resume2000=scope?.companyCode==='2000'&&needsForm===true;
    if(resume2000&&(!/^[a-f0-9]{64}$/.test(formResume?.inputsSha256??'')||
       !/^[a-f0-9]{64}$/.test(formResume?.sourceSha256??'')||
       formResume.sourceSha256!==createHash('sha256').update(bytes).digest('hex')||
       ['prices','giCorrection','dmoInactivity'].some(key=>Object.hasOwn(formResume,key))||
       formResume.scope?.companyCode!=='2000'||formResume.scope?.fiscalYear!==scope.fiscalYear||
       formResume.scope?.fiscalPeriod!==scope.fiscalPeriod))
      throw new Error('Bukti sumber/form TB 2000 tidak sesuai dengan job dan periode.');
    if(Object.hasOwn(manifest,'formRetry')){
      const retry=manifest.formRetry;
      const priorPath=join(out,'compact-master.json');
      const priorFile=await lstat(priorPath);
      if(!resume2000||source!==join(out,'compact-master-repair-1.json')||raw!==join(out,'workbook.xlsx')||
         !priorFile.isFile()||priorFile.isSymbolicLink()||priorFile.size>160*1024*1024||
         !retry||retry.attempt!==1||Object.keys(retry).length!==5||
         retry.sourceSha256!==formResume.sourceSha256||retry.inputsSha256!==formResume.inputsSha256||
         !/^[a-f0-9]{64}$/.test(retry.beforeMappingSha256)||! /^[a-f0-9]{64}$/.test(retry.mappingSha256))
        throw new Error('Bukti manifest retry TB 2000 tidak valid.');
      const prior=JSON.parse((await readFile(priorPath,'utf8')).replace(/^\uFEFF/,'')).desktopMaster;
      const normalize=(x:unknown):unknown=>Array.isArray(x)?x.map(normalize):x&&typeof x==='object'?
        Object.fromEntries(Object.keys(x).sort().map(k=>[k,normalize((x as Record<string,unknown>)[k])])):x;
      const inputDigest=({inputsSha256:_,...input}:Record<string,unknown>)=>
        createHash('sha256').update(JSON.stringify(normalize(input))).digest('hex');
      if(!prior?.formResume||prior.needsForm!==true||prior.workbookRevision||workbookRevision||
         prior.formResume.inputsSha256!==retry.inputsSha256||inputDigest(prior.formResume)!==retry.inputsSha256||
         inputDigest(formResume)!==retry.inputsSha256||typeof formResume.jobId!=='string'||
         !/^[a-f0-9-]{36}$/.test(formResume.jobId)||out!==resolve(out,'..',formResume.jobId)||
         desktopMasterHashes(prior).mappingSha256!==retry.beforeMappingSha256||
         desktopMasterHashes(manifest.desktopMaster).mappingSha256!==retry.mappingSha256||
         JSON.stringify(normalize(prior.adjustments))!==JSON.stringify(normalize(formResume.adjustments))||
         JSON.stringify(normalize(manifest.desktopMaster.adjustments))!==JSON.stringify(normalize(formResume.adjustments)))
        throw new Error('Manifest awal atau perbaikan TB 2000 berbeda dari job/form asli.');
    }
    const reviseInJob=resume2000&&Array.isArray(manifest.desktopMaster.adjustments)&&manifest.desktopMaster.adjustments.length>0;
    if(reviseInJob&&!XLSX.read(bytes,{type:'buffer',bookSheets:true}).SheetNames.includes('CS SIG'))
      throw new Error('Lembar asli Adib CS SIG tidak tersedia; revisi tidak diterbitkan.');
    if(workbookRevision&&createHash('sha256').update(bytes).digest('hex')!==workbookRevision.sourceSha256)
      throw new Error('Excel sumber tidak cocok dengan arsip revisi.');
    const scoped7000=scope?.companyCode==='7000'&&needsForm===true&&scopedForm===true;
    if(scoped7000!==Object.hasOwn(manifest,'tb7000ScopedVerifierReceipt'))
      throw new Error('Bukti render scoped hanya boleh dipakai oleh job TB 7000 yang terautentikasi.');
    const sealPath=join(out,'rendered-coal-receipt.json');
    let scoped;
    if(scoped7000){
      const [scopedStat, sourceInfo, workbookInfo]=await Promise.all([lstat(sealPath),lstat(source),lstat(raw)]);
      if(!scopedStat.isFile()||scopedStat.isSymbolicLink()||scopedStat.size<2||scopedStat.size>8192||
         workbookRevision||Object.hasOwn(manifest,'formRetry')||Object.hasOwn(manifest,'dmoNoProductionGiVerifierReceipt')||
         source!==join(out,'compact-master.json')||raw!==join(out,'workbook.xlsx')||
         !sourceInfo.isFile()||sourceInfo.isSymbolicLink()||!workbookInfo.isFile()||workbookInfo.isSymbolicLink()||rawStat.size<2)
        throw new Error('Sumber lokal render scoped tidak sesuai.');
      const localSeal=JSON.parse((await readFile(sealPath,'utf8')).replace(/^\uFEFF/,''));
      scoped=validateTb7000ScopedArchive(bytes,scope,formResume,manifest.tb7000ScopedVerifierReceipt,localSeal,
        basename(out),manifest.desktopMaster.revision,manifest.desktopMaster.adjustments);
    }
    const hasNoGiForm=!scoped7000&&scope?.companyCode==='7000'&&needsForm===true&&formResume&&Object.hasOwn(formResume,'dmoNoProductionGi');
    const noGiReceipt=manifest.dmoNoProductionGiVerifierReceipt;
    if(Boolean(hasNoGiForm)!==Boolean(noGiReceipt))
      throw new Error('Bukti revalidasi no-GI hanya boleh digunakan untuk form TB 7000 asli.');
    const noGi=hasNoGiForm?{form:formResume,receipt:noGiReceipt}:undefined;
    const packet=await calculateLocalTbWorkbook(bytes,manifest.desktopMaster,resume2000,noGi,scoped);
    if(workbookRevision||reviseInJob||((noGi||scoped)&&manifest.desktopMaster.adjustments.length)){
      const before=await calculateLocalTbWorkbook(bytes,{...manifest.desktopMaster,adjustments:[]},resume2000,noGi,scoped);
      const partitions=manifest.desktopMaster.scope.companyCode==='7000'?
        partitionEmbedded7000Adjustments(XLSX.read(bytes,{type:'buffer',cellFormula:true}),manifest.desktopMaster,
          before.body.groupTotals.find(row=>row.group==='HPP')?.amount):
        {embedded:[],pending:manifest.desktopMaster.adjustments};
      const base=partitions.embedded.length?
        await calculateLocalTbWorkbook(bytes,{...manifest.desktopMaster,adjustments:partitions.embedded},false,noGi,scoped):before;
      // Always produce a separate revision artifact; if all corrections are
      // already present, the added summary is an audit with no pending deltas.
      const revised=buildRevisedWorkbook(bytes,{...manifest.desktopMaster,adjustments:partitions.pending},base.body,packet.body,
        !partitions.pending.length&&partitions.embedded.length>0);
      await writeFile(join(out,'cost-revision.xlsx'),revised,{flag:'wx',mode:0o600});
    }
    await save(out,packet);
    return;
  }
  if (manifest?.resolved?.companyCode === '2000' && !manifest.resolved.input?.supportControl) {
    throw new Error('Company 2000 requires external Rincian/Derivatif control values.');
  }
  const resolved = hydrateAmounts(manifest.resolved) as ResolvedEngineInput;
  let auditRows = manifest.auditRows ?? [];
  if (workbookPath) {
    const scope = parseTbJobScope(manifest.identity?.scope);
    if (!scope) throw new Error('Invalid workbook job scope.');
    const inputPath = resolve(workbookPath), workbookStat = await stat(inputPath);
    if (!workbookStat.isFile() || workbookStat.size > 50 * 1024 * 1024) throw new Error('Workbook exceeds the local input contract.');
    const bytes = await readFile(inputPath);
    if (bytes[0] !== 80 || bytes[1] !== 75 || createHash('sha256').update(bytes).digest('hex') !== manifest.identity.sourceSha256 ||
        !matchesNativeTbFiscalScope(bytes,scope)) throw new Error('File digest or fiscal header does not match the assigned workbook.');
    const parsed = await parseWorkbook(bytes,scope.companyCode);
    const blockers=parsed.issues.filter(x=>x.severity==='ERROR');
    if (blockers.length) throw new Error('Workbook does not pass source validation: '+blockers.map(x=>x.issueCode).join(', '));
    auditRows = parsed.rows.flatMap(row => {
      if (!auditCodes.has(row.logicalSourceCode)) return [];
      const raw=row.rawDataJson;
      const label=raw.AUDIT_LABEL ?? raw.COLUMN_1;
      if (!label?.trim()) return [];
      const value='AUDIT_VALUE' in raw ? raw.AUDIT_VALUE : raw.COLUMN_2;
      return [{source:row.logicalSourceCode as CompactAuditRow['source'],rowNumber:row.sourceRowNumber,
        label,value:normalizeWorkbookAuditValue(value)}];
    });
    if (!auditRows.some((row:CompactAuditRow) => row.source === (scope.companyCode === '2000' ? 'AUDIT_SI' : 'AUDIT_GHOPO')) ||
        (scope.companyCode === '7000' && !auditRows.some((row:CompactAuditRow) => row.source === 'AUDIT_DERIV'))) {
      throw new Error('Workbook lacks independent SI or GHoPO/DERIV audit evidence.');
    }
  }
  const packet = computeDesktopCostPackage(manifest.identity, resolved, auditRows, manifest.coaDirectory ?? []);
  verifyDesktopCostPackage(packet.packageJson, packet.packageSha256, manifest.identity);
  await save(out,packet);
}
async function save(out:string,packet:ReturnType<typeof computeDesktopCostPackage>){
  // Write the transport descriptor last. An incomplete package cannot be submitted.
  await writeFile(join(out, 'cost-evidence.json.gz'), gzipSync(packet.evidenceJson), { flag: 'wx', mode: 0o600 });
  await writeFile(join(out, 'cost-package.json'), packet.packageJson, { flag: 'wx', mode: 0o600 });
  await writeFile(join(out, 'cost-package.sha256'), packet.packageSha256 + '\n', { flag: 'wx', mode: 0o600 });
  console.log(`Engine 1 complete: ${packet.body.physicalLines} evidence lines -> ${packet.body.detail.length} G/L rollups.`);
}
main().catch(e => { console.error(e instanceof Error ? e.message : 'Local cost package failed.'); process.exitCode = 1; });
