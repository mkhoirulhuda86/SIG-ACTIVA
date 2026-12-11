import { NextRequest,NextResponse } from 'next/server';
import { requireCostStructureRead } from '@/lib/cost-structure/auth';
import { isCostStructureAuthorized } from '@/lib/cost-structure/role-authorization';
import { AdjustmentError,createPeriodAdjustment,listPeriodAdjustments,reviewPeriodAdjustment } from '@/lib/cost-structure/adjustments/service';
import { runCostStructureCalculation } from '@/lib/cost-structure/calculations/run-service';
import { parseAdjustmentDraft } from '@/lib/cost-structure/adjustments/input';

import { enqueueTbRevisionForPeriod } from '@/lib/cost-structure/agent/tb-queue';

const respond=(value:unknown,status=200)=>NextResponse.json(value,{status,headers:{'Cache-Control':'private, no-store'}});
const message=(error:string,status:number)=>respond({error},status);
const validId=(id:number)=>Number.isSafeInteger(id)&&id>0;
const canRead=(role:string)=>['ADMIN_SYSTEM','STAFF_ACCOUNTING','SUPERVISOR_ACCOUNTING','AUDITOR_INTERNAL'].includes(role);
type Context={params:Promise<{id:string}>};
function failure(e:unknown){
  if(e instanceof AdjustmentError)return message(e.message,e.status);
  console.error('[cost-adjustments]',e instanceof Error?e.name:'unknown');
  return message('Penyesuaian belum bisa diproses.',500);
}
async function settle(id:number,actor:number,save:{id:number;status:string;shouldRecalculate:boolean}){
  const result={id:save.id,status:save.status};
  if(save.status==='CANCELLED')return {...result,recalculation:'NOT_NEEDED'};
  // Never wait for the desktop before updating the application total.
  const calc=save.shouldRecalculate
    ?runCostStructureCalculation(id,actor).then(run=>({recalculation:'COMPLETED',runId:run.runId})).catch(e=>{
      console.error('[cost-adjustments recalculation]',e instanceof Error?e.name:'unknown');
      return {recalculation:'RETRY_REQUIRED'};
    })
    :Promise.resolve({recalculation:'WAITING_SOURCE'});
  const revision=enqueueTbRevisionForPeriod(id,actor).catch(e=>{
    console.error('[cost-adjustments workbook revision]',e instanceof Error?e.name:'unknown');
    return {status:'RETRY_REQUIRED' as const};
  });
  const [calculation,workbook]=await Promise.all([calc,revision]);
  return {...result,...calculation,revision:workbook};
}
export async function GET(request:NextRequest,context:Context){
  const auth=await requireCostStructureRead(request);if('error' in auth)return auth.error;
  const id=Number((await context.params).id);
  if(!validId(id))return message('Periode tidak valid.',400);
  if(!canRead(auth.user.role))return message('Akses penyesuaian terbatas untuk tim Accounting.',403);
  try{return respond({...await listPeriodAdjustments(id),viewer:auth.user.uid,
    canPrepare:isCostStructureAuthorized(auth.user.role,'PREPARE'),canReview:isCostStructureAuthorized(auth.user.role,'REVIEW')});}catch(e){return failure(e);}
}
export async function POST(request:NextRequest,context:Context){
  const auth=await requireCostStructureRead(request);if('error' in auth)return auth.error;
  const id=Number((await context.params).id);
  if(!validId(id))return message('Periode tidak valid.',400);
  if(request.headers.get('origin')!==request.nextUrl.origin)return message('Origin tidak sesuai.',403);
  const body=await request.json().catch(()=>null);
  const canPrepare=isCostStructureAuthorized(auth.user.role,'PREPARE');
  const canReview=isCostStructureAuthorized(auth.user.role,'REVIEW');
  try{
    if(body?.action==='save'||body?.action==='draft'){
      if(!canPrepare)return message('Hanya petugas Accounting yang bisa menyimpan penyesuaian.',403);
      const input=parseAdjustmentDraft(body.draft);
      if(!input)return message('Kategori, subgrup, nominal, alasan, dan referensi wajib diisi dengan benar.',422);
      return respond(await settle(id,auth.user.uid,await createPeriodAdjustment(id,auth.user.uid,input)),201);
    }
    if(body?.action==='approve'||body?.action==='cancel'){
      if(!canReview&&!canPrepare)return message('Aksi tidak diizinkan.',403);
      if(typeof body.adjustmentId!=='number'||!validId(body.adjustmentId))return message('Penyesuaian tidak valid.',400);
      return respond(await settle(id,auth.user.uid,await reviewPeriodAdjustment(id,body.adjustmentId,auth.user.uid,body.action,canReview)));
    }
    return message('Aksi penyesuaian tidak valid.',400);
  }catch(e){return failure(e);}
}
