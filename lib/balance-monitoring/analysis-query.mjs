import {Prisma} from '@prisma/client';
import {HybridError} from './hybrid-upload.mjs';
import {reportOptions,collapseReport,movementReport,buildSummary} from './report-model.mjs';
import {makeExecutive,parseFilters,compareStreams} from './analysis-model.mjs';
import {compareAccountGroups} from './balance-order.mjs';
const orderOptions=opts=>({...opts,accountGroup:(opts?.accountGroup??[]).sort(compareAccountGroups),status:['LO','AB','OS','UNMAPPED']});
const day=d=>d.toISOString().slice(0,10);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(message,status=400)=>{throw new HybridError(message,status);};
const base=ids=>Prisma.sql`WITH classified AS (
 SELECT a."snapshotId",a."companyCode",a."glAccount",a."documentType",a."postingYear",a."agingBand",a.currency,a.lines,a.gross,a.signed,
 COALESCE(g."group",'Unmapped') AS "accountGroup",
 CASE WHEN a."customerKey"<>'' AND a."vendorKey"<>'' AND a."customerKey"<>a."vendorKey" THEN 'Ambiguous' WHEN a."customerKey"='' AND a."vendorKey"='' THEN 'No Party' ELSE COALESCE(p.category,'Unmapped') END AS "partyCategory",
 CASE WHEN a."customerKey"<>'' AND a."vendorKey"<>'' AND a."customerKey"<>a."vendorKey" THEN '' ELSE COALESCE(NULLIF(a."customerKey",''),a."vendorKey") END AS "partyCode",
 CASE WHEN g."normalSide" IS NULL OR g."normalSide" NOT IN ('D','C') THEN 'UNMAPPED' WHEN (g."normalSide"='D' AND a.polarity='NEG') OR (g."normalSide"='C' AND a.polarity='POS') THEN 'AB' WHEN a.polarity<>'ZERO' AND a."agingBand" IN ('366–730','>730') THEN 'LO' ELSE 'OS' END AS status
 FROM public.balance_snapshot_aggregates a LEFT JOIN public.balance_account_master g ON g.gl=a."glAccount"
 LEFT JOIN public.balance_party_master p ON p.code=COALESCE(NULLIF(a."customerKey",''),a."vendorKey")
 WHERE a."snapshotId" IN (${Prisma.join(ids.map(id=>Prisma.sql`${id}::uuid`))})
 )`;
const filter=f=>Prisma.sql`WHERE currency=${f.currency}
 AND (${f.companyCode??''}='' OR "companyCode"=${f.companyCode??''})
 AND (${f.companyScope??''}='' OR "companyCode" IN ('2000','7000','7900'))
 AND (${f.accountGroup??''}='' OR "accountGroup"=${f.accountGroup??''})
 AND (${f.glAccount??''}='' OR "glAccount"=${f.glAccount??''})
 AND (${f.documentType??''}='' OR "documentType"=${f.documentType??''})
 AND (${f.partyCategory??''}='' OR "partyCategory"=${f.partyCategory??''})
 AND (${f.partyCode??''}='' OR "partyCode"=${f.partyCode??''})
 AND (${f.postingYear??''}='' OR "postingYear"=${f.postingYear??''})
 AND (${f.agingBand??''}='' OR "agingBand"=${f.agingBand??''})
 AND (${f.status??''}='' OR status=${f.status??''})`;
const valid={state:'READY',reconciled:true,aggregateReady:true};
export async function queryExecutive(db,params){const f=parseFilters(params),mode=params.get('mode')||'monthly';if(!['monthly','running'].includes(mode))fail('Mode tren tidak valid');
 // Read consistent master revisions and monthly pointers within one repeatable-read transaction.
 return db.$transaction(async tx=>{const months=await tx.balanceSnapshotMonth.findMany({where:{snapshot:valid},include:{snapshot:true},orderBy:{month:'desc'},take:120});
 const periods=months.map(m=>({id:m.snapshotId,month:m.month,asOf:day(m.snapshot.asOf),revision:m.snapshot.revision,rawAvailable:m.snapshot.rawAvailable&&!m.snapshot.purgePendingAt,coverageHash:m.snapshot.coverageHash})).reverse();
 if(!periods.length)return {periods:[],model:null,options:{},filters:f,current:null,baseline:null};
 const requested=params.get('current');const current=requested?periods.find(p=>p.id===requested):periods.at(-1);if(!current)fail('Snapshot bulanan sudah berubah; refresh dashboard',409);
 const selectedBase=params.get('baseline');const baseline=selectedBase?periods.find(p=>p.id===selectedBase):periods.find(p=>p.month.startsWith(current.month.slice(0,4))&&p.month<=current.month)??current;if(!baseline||baseline.month>current.month)fail('Periode baseline tidak valid');
 if(params.get('only')==='meta'){
 const [opts]=await tx.$queryRaw(Prisma.sql`${base([current.id,baseline.id])} SELECT array_agg(DISTINCT "companyCode" ORDER BY "companyCode") AS "companyCode",array_agg(DISTINCT "accountGroup" ORDER BY "accountGroup") AS "accountGroup",array_agg(DISTINCT "glAccount" ORDER BY "glAccount") AS "glAccount",array_agg(DISTINCT "documentType" ORDER BY "documentType") AS "documentType",array_agg(DISTINCT "partyCategory" ORDER BY "partyCategory") AS "partyCategory",array_agg(DISTINCT "postingYear" ORDER BY "postingYear") AS "postingYear",array_agg(DISTINCT "agingBand" ORDER BY "agingBand") AS "agingBand",array_agg(DISTINCT currency ORDER BY currency) AS currency FROM classified`);
 return {periods,current,baseline,options:orderOptions(opts)}; }
 let trendPeriods=periods.filter(p=>p.month>=baseline.month&&p.month<=current.month);if(mode==='running'){const a=await tx.balanceSnapshot.findMany({where:{...valid,asOf:{gte:new Date(current.month+'-01T00:00:00Z'),lte:new Date(current.asOf+'T00:00:00Z')}},orderBy:[{asOf:'asc'},{revision:'asc'}],take:500});trendPeriods=a.filter(s=>day(s.asOf)<current.asOf||s.revision<=current.revision).map(s=>({id:s.id,month:day(s.asOf).slice(0,7),asOf:day(s.asOf),revision:s.revision}));}
 const trendRows=await tx.$queryRaw(Prisma.sql`${base(trendPeriods.map(p=>p.id))} SELECT "snapshotId",COALESCE(sum(gross) FILTER (WHERE status='LO'),0)::text AS lo,COALESCE(sum(gross) FILTER (WHERE status='AB'),0)::text AS ab FROM classified ${filter(f)} GROUP BY "snapshotId"`);
 const byId=new Map(trendRows.map(p=>[p.snapshotId,p]));const points=trendPeriods.map(p=>({id:p.id,asOf:p.asOf,label:mode==='monthly'?p.month:p.asOf.slice(8)+'/'+p.asOf.slice(5,7)+' · r'+p.revision,lo:byId.get(p.id)?.lo??'0',ab:byId.get(p.id)?.ab??'0'}));
 if(params.get('only')==='trend')return {trend:makeExecutive([],points,{asOf:current.asOf,currency:f.currency,from:baseline.month}).trend};
 const groups=await tx.$queryRaw(Prisma.sql`${base([current.id])}, filtered AS (SELECT * FROM classified ${filter(f)})
 SELECT CASE WHEN GROUPING("companyCode")=0 AND GROUPING("accountGroup")=0 THEN 'heatmap' WHEN GROUPING("companyCode")=0 THEN 'company' WHEN GROUPING("accountGroup")=0 THEN 'account' WHEN GROUPING("agingBand")=0 THEN 'age' WHEN GROUPING("partyCategory")=0 THEN 'party' ELSE 'total' END AS kind,
 COALESCE("accountGroup","companyCode","agingBand","partyCategory",'') AS label,"companyCode","accountGroup",status,sum(gross)::text AS gross,sum(lines)::int AS lines
 FROM filtered GROUP BY status,GROUPING SETS ((),("companyCode"),("accountGroup"),("agingBand"),("partyCategory"),("companyCode","accountGroup"))`);
 const [opts]=params.get('skipOptions')==='1'?[null]:await tx.$queryRaw(Prisma.sql`${base([current.id,baseline.id])} SELECT array_agg(DISTINCT "companyCode" ORDER BY "companyCode") AS "companyCode",array_agg(DISTINCT "accountGroup" ORDER BY "accountGroup") AS "accountGroup",array_agg(DISTINCT "glAccount" ORDER BY "glAccount") AS "glAccount",array_agg(DISTINCT "documentType" ORDER BY "documentType") AS "documentType",array_agg(DISTINCT "partyCategory" ORDER BY "partyCategory") AS "partyCategory",array_agg(DISTINCT "postingYear" ORDER BY "postingYear") AS "postingYear",array_agg(DISTINCT "agingBand" ORDER BY "agingBand") AS "agingBand",array_agg(DISTINCT currency ORDER BY currency) AS currency FROM classified`);
 return {periods,current,baseline,options:opts?orderOptions(opts):null,filters:f,model:makeExecutive(groups,points,{asOf:current.asOf,currency:f.currency,from:baseline.month})};
 },{isolationLevel:'RepeatableRead',timeout:30000,maxWait:10000});
}
export async function queryComparison({db,reader,params}){const baseline=params.get('baseline'),current=params.get('current');if(!baseline||!current||!UUID.test(baseline)||!UUID.test(current))fail('Pilih dua snapshot bulanan');const filters=parseFilters(params);const lease=await reader.acquire([baseline,current]);try{const a=lease.rows.find(r=>r.id===baseline),b=lease.rows.find(r=>r.id===current);if(a.coverageHash!==b.coverageHash)fail('Cakupan berbeda; movement tidak dapat dihitung',409);const [accounts,parties]=await db.$transaction([db.balanceAccountMaster.findMany(),db.balancePartyMaster.findMany()],{isolationLevel:'RepeatableRead'});return await compareStreams({baseline:reader.stream(lease,baseline,{companyCode:filters.companyCode}),...(params.get('only')==='progress'?{currentKeys:reader.membershipKeys(lease,current,{companyCode:filters.companyCode})}:{current:reader.stream(lease,current,{companyCode:filters.companyCode})}),baselineDate:day(a.asOf),currentDate:day(b.asOf),filters,accounts:new Map(accounts.map(r=>[r.gl,r])),parties:new Map(parties.map(r=>[r.code,r]))});}finally{await reader.release(lease).catch(()=>{});}}

// Summary and detail aggregate SQL never downloads raw. Movement is explicit and uses the same filter/master logic.
export async function queryReport({db,reader,params}){
 const {level,movement}=reportOptions(params),f=parseFilters(params),compare=level==='summary'&&movement==='Baseline'&&params.get('compare')==='1';const baseline=params.get('baseline'),current=params.get('current');if(!baseline||!current||!UUID.test(baseline)||!UUID.test(current))fail('Pilih dua snapshot bulanan');
 const id=movement==='Current'?current:baseline;
 const info=await db.$transaction(async tx=>{const monthly=await tx.balanceSnapshotMonth.findMany({where:{snapshotId:{in:[baseline,current]},snapshot:valid},include:{snapshot:true}});const a=monthly.find(x=>x.snapshotId===baseline),b=monthly.find(x=>x.snapshotId===current);if(!a||!b||a.month>b.month)fail('Periode report tidak valid; refresh dashboard',409);const scope=await tx.balanceSnapshotScope.findMany({where:{snapshotId:id},select:{companyCode:true},distinct:['companyCode']});
  if(compare||movement==='Open'||movement==='Closed')return {a:a.snapshot,b:b.snapshot,companies:scope.map(x=>x.companyCode),rows:null};
  const extra=level==='summary'?Prisma.empty:level==='gl'?Prisma.sql`,"glAccount"`:Prisma.sql`,"glAccount","partyCode"`;
  const rows=await tx.$queryRaw(Prisma.sql`${base([id])} SELECT "accountGroup","partyCategory","companyCode",status ${extra},sum(signed)::text AS signed,sum(gross)::text AS gross,sum(lines)::int AS lines FROM classified ${filter(f)} AND (${f.status??''}<>'' OR status IN ('LO','AB')) GROUP BY "accountGroup","partyCategory","companyCode",status ${extra} LIMIT 20001`);
  if(rows.length>20000)fail('Persempit filter GL/party untuk report ini',413);return {a:a.snapshot,b:b.snapshot,companies:scope.map(x=>x.companyCode),rows:collapseReport(rows,level)};
 },{isolationLevel:'RepeatableRead',timeout:30000,maxWait:10000});
 let rows=info.rows,movementSummary=null;if(rows===null){if(!reader)fail('Pembacaan arsip belum diaktifkan',503);if(info.a.coverageHash!==info.b.coverageHash)fail('Cakupan berbeda; movement diblokir',409);const lease=await reader.acquire([baseline,current]);try{const [accounts,parties]=await db.$transaction([db.balanceAccountMaster.findMany(),db.balancePartyMaster.findMany()],{isolationLevel:'RepeatableRead'});rows=await movementReport({baseline:reader.stream(lease,baseline,{companyCode:f.companyCode}),currentKeys:reader.membershipKeys(lease,current,{companyCode:f.companyCode}),baselineDate:day(info.a.asOf),filters:f,accounts:new Map(accounts.map(x=>[x.gl,x])),parties:new Map(parties.map(x=>[x.code,x])),level,movement:compare?'Both':movement});if(compare){movementSummary={open:buildSummary(rows.Open,info.companies),closed:buildSummary(rows.Closed,info.companies)};rows=collapseReport([...rows.Open,...rows.Closed],level);}if(rows.length>20000)fail('Persempit filter untuk report ini',413);}finally{await reader.release(lease).catch(()=>{});}}
 const summary=buildSummary(rows,info.companies);const categories=summary.filter(x=>x.category!=='TOTAL').map(x=>x.category);const followUps=categories.length?await db.balanceFollowUp.findMany({where:{category:{in:categories}},select:{category:true,pic:true,reasonLo:true,actionLo:true,reasonAb:true,actionAb:true,revision:true}}):[];
 return {level,movement,currency:f.currency,baseline:day(info.a.asOf),current:day(info.b.asOf),rows,summary,movementSummary,followUps};
}
