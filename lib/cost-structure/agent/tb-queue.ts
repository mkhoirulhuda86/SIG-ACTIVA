import {matchesNativeTbFiscalScope} from './tb-workbook-period';
import { createHash, randomUUID } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { AgentError, equalHash, secret, sha } from '@/lib/hpp/agent-server';
import { parseWorkbook } from '@/lib/cost-structure/parsers';
import { costStructureStorage } from '@/lib/cost-structure/storage/supabase-storage';
import { parseTbSourceMode, parseTbJobScope, tbCompactReady, tbPreviewReady, TB_EXTRACT_KIND, type TbJobScope } from './tb-preview';

type Queryable = Pick<typeof prisma,'$queryRaw'|'$executeRaw'>;
type Pending = TbJobScope & {id:string;createdAt:Date};
import {archiveTbEnabled, signTbWorkbookUpload, tbArchivePath, verifyTbWorkbook} from './tb-archive';
import type { DesktopMaster } from './desktop-workbook';
type Result = Pending & {status:string; leaseHash:string|null; leaseUntil:Date|null; resultHash:string|null; compactPlan:DesktopMaster|null; summary:unknown};
type ArchivedWorkbook = { sha256:string; size:number; sourceWithSeparateAdjustments:boolean };
export const compactTbEnabled=()=>tbCompactReady(process.env);
export const tbEnabled=()=>compactTbEnabled()||tbPreviewReady(process.env);
export const validTbId=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(x);

export async function tbState(tx:Queryable,id:string,compactCapable=false) {
  const [row]=await tx.$queryRaw<{active:boolean;oldest:Date|null}[]>`SELECT
    EXISTS(SELECT 1 FROM public.cost_tb_agent_jobs WHERE "deviceId"=${id} AND status='RUNNING' AND "leaseUntil">now()) AS active,
    (SELECT min("createdAt") FROM public.cost_tb_agent_jobs WHERE "deviceId"=${id} AND status='QUEUED' AND ((NOT ${compactTbEnabled()} AND "compactPlan" IS NULL) OR (${compactCapable} AND "compactPlan" IS NOT NULL))) AS oldest`;
  return row??{active:false,oldest:null};
}

export async function tbHistory(tx:Queryable,id:string){
  return tx.$queryRaw<(Pending & {status:string; summary:unknown})[]>`SELECT id,"companyCode","fiscalYear","fiscalPeriod",status,"createdAt",summary FROM public.cost_tb_agent_jobs WHERE "deviceId"=${id} ORDER BY "createdAt" DESC LIMIT 60`;
}

export async function enqueueTb(id:string, actor:number, scope:TbJobScope){
  const compact=compactTbEnabled();
  const master=compact?await (await import('./desktop-master')).loadDesktopMaster(prisma,scope):null;
  if(compact&&(!master||Buffer.byteLength(JSON.stringify(master),'utf8')>1_000_000))
    throw new AgentError('Master mapping belum siap untuk company/periode ini di staging.',409);
  const [out]=await prisma.$queryRaw<Pending[]>`INSERT INTO public.cost_tb_agent_jobs (id,"deviceId","requestedById","companyCode","fiscalYear","fiscalPeriod","compactPlan")
    SELECT ${randomUUID()}::uuid,d.id,${actor},${scope.companyCode},${scope.fiscalYear},${scope.fiscalPeriod},${master?JSON.stringify(master):null}::jsonb
    FROM public.desktop_agent_devices d JOIN public.cost_companies c ON c."companyCode"=${scope.companyCode} AND c.active
    WHERE d.id=${id} AND d."revokedAt" IS NULL ON CONFLICT DO NOTHING
    RETURNING id,"companyCode","fiscalYear","fiscalPeriod","createdAt"`;
  if(!out)throw new AgentError('Perangkat belum aktif, company tidak tersedia, atau periode sudah ada di antrean.',409);
  return out;
}

export async function claimTb(tx:Queryable,id:string,compactCapable=false){
  // The caller already holds the shared desktop_agent_devices row lock.
  await tx.$executeRaw`UPDATE public.cost_tb_agent_jobs SET status='FAILED', "completedAt"=now(),"leaseUntil"=NULL,
    summary='{"reason":"LEASE_EXPIRED"}'::jsonb WHERE "deviceId"=${id} AND status='RUNNING' AND "leaseUntil"<=now()`;
  const lease=secret(),leaseUntil=new Date(Date.now()+25*60_000);
  const [row]=await tx.$queryRaw<(Pending & {compactPlan:DesktopMaster|null})[]>`UPDATE public.cost_tb_agent_jobs SET status='RUNNING',"leaseHash"=${sha(lease)},"leaseUntil"=${leaseUntil}
    WHERE id=(SELECT id FROM public.cost_tb_agent_jobs WHERE "deviceId"=${id} AND status='QUEUED' AND ((NOT ${compactTbEnabled()} AND "compactPlan" IS NULL) OR (${compactCapable} AND "compactPlan" IS NOT NULL)) ORDER BY "createdAt",id LIMIT 1)
    RETURNING id,"companyCode","fiscalYear","fiscalPeriod","createdAt","compactPlan"`;
  if(!row)return null;
  return {id:row.id, kind:TB_EXTRACT_KIND, parameters:{companyCode:row.companyCode,fiscalYear:row.fiscalYear,fiscalPeriod:row.fiscalPeriod,...(row.compactPlan?{compactPlan:row.compactPlan,...(archiveTbEnabled()?{archiveRequired:true}:{})}:{})},lease,leaseUntil:leaseUntil.toISOString()};
}

function scopedHash(bytes:Buffer){return createHash('sha256').update(bytes).digest('hex');}
const MAX_TB=2*1024*1024;

export async function handleTbAgent(id:string,b:Record<string,unknown>){
  if(!validTbId(b.jobId)||typeof b.lease!=='string'||! /^[a-f0-9]{64}$/.test(b.lease))throw new AgentError('Invalid TB job or lease',400);
  const jobId=b.jobId, leaseHash=sha(b.lease);
  return prisma.$transaction(async tx=>{
    const current=await tx.desktopAgentDevice.updateMany({where:{id,revokedAt:null},data:{lastSeenAt:new Date()}});
    if(current.count!==1)throw new AgentError('Unauthorized',401);
    const [row]=await tx.$queryRaw<Result[]>`SELECT * FROM public.cost_tb_agent_jobs WHERE id=${jobId}::uuid AND "deviceId"=${id} FOR UPDATE`;
    if(!row?.leaseHash||!equalHash(row.leaseHash,leaseHash))throw new AgentError('Invalid TB job or lease',409);
    const complete=b.action==='complete';
    if(compactTbEnabled()&&!row.compactPlan)throw new AgentError('Compact preview requires a pinned job plan.',409);
    if(b.action==='prepareWorkbook'){
      if(!archiveTbEnabled()||!row.compactPlan||row.status!=='RUNNING'||!row.leaseUntil||row.leaseUntil.valueOf()<=Date.now())
        throw new AgentError('Workbook staging atau lease tidak aktif.',409);
      if(typeof b.sourceSha256!=='string')throw new AgentError('Identitas workbook tidak valid.',400);
      const path=tbArchivePath(row.compactPlan.scope,jobId,b.sourceSha256);
      const prior=(row.summary as {archiveDigest?:string}|null)?.archiveDigest;
      if(prior&&prior!==b.sourceSha256)throw new AgentError('Sudah ada workbook berbeda untuk job ini.',409);
      if(!prior)await tx.$executeRaw`UPDATE public.cost_tb_agent_jobs SET summary=${JSON.stringify({archiveDigest:b.sourceSha256})}::jsonb WHERE id=${jobId}::uuid`;
      return {id:jobId,...await signTbWorkbookUpload(path)};
    }
    if(row.compactPlan && complete){
      if(!compactTbEnabled())throw new AgentError('Compact staging is disabled',404);
      if(typeof b.compactJson!=='string'||typeof b.sha256!=='string'||!/^([a-f0-9]{64})$/.test(b.sha256)||
        typeof b.sourceSha256!=='string'||!/^([a-f0-9]{64})$/.test(b.sourceSha256)||!parseTbSourceMode(b.mode)||
        Buffer.byteLength(b.compactJson,'utf8')>900_000)throw new AgentError('Invalid compact results',400);
      if(row.status!=='REVIEW'&&(row.status!=='RUNNING'||!row.leaseUntil||row.leaseUntil.valueOf()<=Date.now()))
        throw new AgentError('TB lease expired',409);
      const {desktopMasterHashes}=await import('./desktop-workbook');
      const {loadDesktopMaster}=await import('./desktop-master');
      const plan=desktopMasterHashes(row.compactPlan);
      if(row.status==='RUNNING'){
        const current=await loadDesktopMaster(tx,row.compactPlan.scope);
        const now=current?desktopMasterHashes(current):null;
        if(!now||now.mappingSha256!==plan.mappingSha256||now.adjustmentSha256!==plan.adjustmentSha256)
          throw new AgentError('Mapping or corrections changed; request a fresh job.',409);
      }
      const archive=archiveTbEnabled();
      if(archive&&row.status==='REVIEW'&&(row.summary as {workbook?:ArchivedWorkbook}|null)?.workbook?.sha256!==b.sourceSha256)
        throw new AgentError('Workbook untuk revisi ini belum tersedia.',409);
      const sourceSha256=b.sourceSha256;
      if(archive&&row.status==='RUNNING'&&(row.summary as {archiveDigest?:string}|null)?.archiveDigest!==sourceSha256)
        throw new AgentError('Upload workbook belum disiapkan untuk job ini.',409);
      const {acceptCompactCostCandidate}=await import('./compact-candidate');
      try{
        const accepted=await acceptCompactCostCandidate({id:jobId,status:row.status==='REVIEW'?'REVIEW':'RUNNING',
          current:row.summary as Parameters<typeof acceptCompactCostCandidate>[0]['current'],
          identity:{scope:row.compactPlan.scope,sourceSha256:b.sourceSha256,...plan}},b.compactJson,b.sha256,
          async({metadata,compactJson})=>{
            const workbook:ArchivedWorkbook|undefined=archive?{
              sha256:sourceSha256,
              size:await verifyTbWorkbook(tbArchivePath(row.compactPlan!.scope,jobId,sourceSha256)),
              sourceWithSeparateAdjustments:row.compactPlan!.adjustments.length>0,
            }:undefined;
            const written=await tx.$executeRaw`UPDATE public.cost_tb_agent_jobs
              SET status='REVIEW',"leaseUntil"=NULL,"completedAt"=now(),"resultHash"=${metadata.digest},
              "compactPacket"=${compactJson},summary=${JSON.stringify({...metadata,reviewOnly:true,sourceMode:b.mode,...(workbook?{workbook}:{})})}::jsonb
              WHERE id=${jobId}::uuid AND status='RUNNING' AND "leaseUntil">now()`;
            return written===1?'STAGED':'STALE';
          });
        return {id:jobId,...accepted};
      }catch(e){
        if(e instanceof AgentError||(e && typeof e==='object'&&'code' in e))throw e;
        throw new AgentError(e instanceof Error&&e.message==='The job lease or input revision changed before review.'
          ? e.message : 'Paket hasil atau versi job tidak valid untuk review.',409);
      }
    }
    const file=typeof b.workbook==='string'&&b.workbook.length<=Math.ceil(MAX_TB/3)*4&&/^[A-Za-z0-9+/]+={0,2}$/.test(b.workbook)?Buffer.from(b.workbook,'base64'):null;
    const fileHash=file?scopedHash(file):null;
    if(complete&&row.status==='REVIEW'&&row.resultHash&&row.resultHash===fileHash)return {id:jobId,status:'REVIEW'};
    if(row.status!=='RUNNING'||!row.leaseUntil||row.leaseUntil.valueOf()<=Date.now())throw new AgentError('TB lease expired',409);
    if(b.action==='defer'){
      if(b.state!=='WAITING_LOGIN'&&b.state!=='SAP_BLOCKED')throw new AgentError('Invalid TB defer state',400);
      await tx.$executeRaw`UPDATE public.cost_tb_agent_jobs SET status='QUEUED',"leaseUntil"=NULL,"leaseHash"=NULL WHERE id=${jobId}::uuid`;
      return {id:jobId,status:'QUEUED'};
    }
    if(b.action==='fail'){
      const reason=typeof b.code==='string'&&['SCRIPT_FAILED','SCRIPT_TIMEOUT','INVALID_OUTPUT','WORKBOOK_ARCHIVE_FAILED'].includes(b.code)?b.code:'SCRIPT_FAILED';
      await tx.$executeRaw`UPDATE public.cost_tb_agent_jobs SET status='FAILED',"leaseUntil"=NULL,"completedAt"=now(),summary=${JSON.stringify({reason})}::jsonb WHERE id=${jobId}::uuid`;
      return {id:jobId,status:'FAILED'};
    }
    const scope=parseTbJobScope(b.scope), sourceMode=parseTbSourceMode(b.mode);
    if(!complete||!sourceMode||!scope||scope.companyCode!==row.companyCode||scope.fiscalYear!==row.fiscalYear||scope.fiscalPeriod!==row.fiscalPeriod||
      !file||file.length>MAX_TB||file[0]!==80||file[1]!==75||b.sha256!==fileHash)throw new AgentError('Invalid TB workbook evidence',400);
    const goodPeriod=matchesNativeTbFiscalScope(file,scope);
    const parsed=goodPeriod?await parseWorkbook(file,row.companyCode).catch(()=>null):null;
    if(!parsed||!parsed.rows.some(r=>r.logicalSourceCode==='TB'&&r.coaCodeRaw)||parsed.issues.some(r=>r.severity==='ERROR')) {
      const summary=JSON.stringify({reason:goodPeriod?'WORKBOOK_NOT_READY':'FISCAL_HEADER_INVALID', issues:parsed?.issues.map(i=>i.issueCode).slice(0,30)??[]});
      await tx.$executeRaw`UPDATE public.cost_tb_agent_jobs SET status='FAILED',"leaseUntil"=NULL,"completedAt"=now(),summary=${summary}::jsonb WHERE id=${jobId}::uuid`;
      return {id:jobId,status:'FAILED'};
    }
    const objectKey=`tb-agent-candidates/${row.companyCode}/${row.fiscalYear}/${row.fiscalPeriod}/${jobId}-${fileHash}.xlsx`;
    // Content-addressed per job. No current upload or period row is changed.
    if(!await costStructureStorage.exists(objectKey))
      await costStructureStorage.upload(objectKey,file,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const summary=JSON.stringify({reviewOnly:true,sourceMode,sourceCount:parsed.sources.length,rowCount:parsed.rows.length});
    await tx.$executeRaw`UPDATE public.cost_tb_agent_jobs SET status='REVIEW',"leaseUntil"=NULL,"completedAt"=now(),"resultHash"=${fileHash},"objectKey"=${objectKey},summary=${summary}::jsonb WHERE id=${jobId}::uuid`;
    return {id:jobId,status:'REVIEW'};
  },{timeout:30_000});
}
