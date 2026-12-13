import {createHash} from 'node:crypto';
import {Prisma} from '@prisma/client';
import * as XLSX from 'xlsx';
import {readFinal7000CoalReferences} from '../parsers/company-7000-final-references';
import {validateScopedNoProductionGi} from './tb7000-scoped-no-production-gi';
import {parseTbJobScope,type TbJobScope} from './tb-protocol';
const low='1121000009',medium='1121000010',materials=[low,medium];
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hash=/^[a-f0-9]{64}$/;
const months=['jan january januari','feb february februari','mar march maret','apr april','mei may','jun june juni','jul july juli',
 'agu agt ags aug august agustus','sep sept september','okt oct oktober october','nov november','des dec desember december'].map(x=>new Set(x.split(' ')));
const material=(x:unknown)=>typeof x==='string'&&/^\d{3}-?\d{3}-?\d{4}$/.test(x)?x.replaceAll('-',''):'';
const iso=(x:Date)=>x.toISOString().slice(0,10);
const D=(v:Prisma.Decimal.Value)=>new Prisma.Decimal(v);
const money=(x:Prisma.Decimal)=>x.toDecimalPlaces(2,Prisma.Decimal.ROUND_HALF_UP);
const canon=(x:unknown):string=>JSON.stringify(canonical(x));
const canonical=(x:unknown):unknown=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?
 Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical((x as Record<string,unknown>)[k])])):x;
const fail=():never=>{throw new Error('Bukti render DMO, formula atau nilai cache Excel tidak sesuai dengan form TB 7000 yang sama.');};
function record(x:unknown,keys?:readonly string[]):Record<string,unknown>{
 if(!x||typeof x!=='object'||Array.isArray(x)||(keys&&(Object.keys(x).length!==keys.length||!keys.every(k=>Object.hasOwn(x,k)))))return fail();
 return x as Record<string,unknown>;
}
const valid=(x:unknown):x is string=>typeof x==='string'&&hash.test(x);
const ref=(x:unknown):x is string=>typeof x==='string'&&x.trim().length>=5&&x.length<=160&&!/^[=+@-]|[\u0000-\u001f\u007f]/.test(x.trim());
const scopeKeys=['companyCode','fiscalYear','fiscalPeriod'] as const;
const sameScope=(x:unknown,scope:TbJobScope)=>canon(record(x,scopeKeys))===canon(scope);
const fileSha=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
const dateMonths=(x:unknown,y:number,m:number)=>x instanceof Date?x.getUTCFullYear()===y&&x.getUTCMonth()+1===m:
 typeof x==='string'&&months[m-1]?.has(x.trim().toLowerCase().replace(/\.$/,''));
const eqMonth=(a:unknown,b:unknown)=>a instanceof Date&&b instanceof Date?a.valueOf()===b.valueOf():a===b;
const decimal=(x:unknown)=>typeof x==='number'||typeof x==='string'?
 (/^\d{1,16}(?:\.\d{1,12})?$/.test(String(x))?D(x):fail()):fail();

export type ScopedCoalReceipt={scope:TbJobScope;form:unknown;receipt:unknown;render:unknown};
export type VerifiedScopedCoal={
 active:{row:number;coal:Prisma.Decimal;inbound:Prisma.Decimal}[];lowRow:number;mediumRow:number;omitted:boolean;deducted:Prisma.Decimal;
};

export function validateTb7000ScopedArchive(bytes:Uint8Array,scope:TbJobScope,form:unknown,receipt:unknown,render:unknown,
 jobId:string,revision:number,adjustments:unknown):ScopedCoalReceipt {
 const c={scope,form,receipt,render};
 const checked=readTb7000ScopedReceipt(c);
 if(checked.s.jobId!==jobId||checked.s.masterRevision!==revision||canon(checked.s.adjustments)!==canon(adjustments)||
    checked.seal.workbookSha256===checked.s.sourceSha256||checked.seal.workbookSha256!==fileSha(bytes))fail();
 return c;
}
function readTb7000ScopedReceipt({scope,form,receipt,render}:ScopedCoalReceipt){
 const s=record(form), omitted=Object.hasOwn(s,'dmoNoProductionGi'), k=omitted?['dmoNoProductionGi']:[];
 record(s,['protocol','jobId','scope','sourceSha256','masterRevision','submittedAt','prices','giCorrection','adjustments',
   'inputsSha256','baselineAdjustmentSha256',...k]);
 const r=record(receipt,['protocol','jobId','scope','sourceSha256','captureSha256','profileSha256','window',
   'inputsSha256','omittedMaterial',...(omitted?['dmoNoProductionGiVerifiedSha256']:[])]);
 const seal=record(render,['protocol','jobId','scope','captureSha256','profileSha256','sourceSha256','inputsSha256','workbookSha256']);
 const yr=scope.fiscalYear,mo=scope.fiscalPeriod;
 const window={postingFrom:iso(new Date(Date.UTC(yr,mo-1,1))),postingTo:iso(new Date(Date.UTC(yr,mo,0)))};
 const {inputsSha256,...unsigned}=s;
 if(scope.companyCode!=='7000'||!parseTbJobScope(scope)||s.protocol!==1||r.protocol!==1||seal.protocol!==1||
    typeof s.jobId!=='string'||!uuid.test(s.jobId)||!sameScope(s.scope,scope)||!sameScope(r.scope,scope)||!sameScope(seal.scope,scope)||
    s.jobId!==r.jobId||s.jobId!==seal.jobId||!Number.isSafeInteger(s.masterRevision)||Number(s.masterRevision)<=0||
    !Number.isSafeInteger(s.submittedAt)||Number(s.submittedAt)<=0||!Array.isArray(s.adjustments)||
    ![s.sourceSha256,s.inputsSha256,s.baselineAdjustmentSha256,r.captureSha256,r.profileSha256,seal.workbookSha256].every(valid)||
    s.sourceSha256!==r.sourceSha256||r.sourceSha256!==seal.sourceSha256||r.captureSha256!==seal.captureSha256||
    r.profileSha256!==seal.profileSha256||inputsSha256!==r.inputsSha256||inputsSha256!==seal.inputsSha256||
    inputsSha256!==fileSha(Buffer.from(canon(unsigned)))||canon(r.window)!==canon(window))return fail();
 const gi=record(s.giCorrection,['rule','reference']);
 if(!ref(gi.reference)||!['NO_GI_CORRECTION','LOW_NET_OF_MEDIUM_GI'].includes(String(gi.rule)))return fail();
 const prices=new Map<string,{display:string;price:Prisma.Decimal;reference:string}>();
 if(!Array.isArray(s.prices)||s.prices.length!==(omitted?1:2))return fail();
 for(const p of s.prices){
   const price=record(p,['material','price','unit','reference']), mat=material(price.material);
   if(!materials.includes(mat)||prices.has(mat)||price.unit!=='IDR/TON'||!ref(price.reference)||
      typeof price.price!=='string'||!/^(?:0|[1-9]\d{0,9})\.\d{4}$/.test(price.price)||D(price.price).lte(0))return fail();
   prices.set(mat,{display:String(price.material),price:D(price.price),reference:price.reference});
 }
 if(!prices.has(low)||(!omitted&&!prices.has(medium)))return fail();
 if(omitted){
   const p=record(s.dmoNoProductionGi);
   if(r.omittedMaterial!==medium||material(p.material)!==medium||gi.rule!=='NO_GI_CORRECTION'||
      r.dmoNoProductionGiVerifiedSha256!==inputsSha256)return fail();
   validateScopedNoProductionGi(p,{scope,jobId:s.jobId,sourceSha256:String(s.sourceSha256)},
     {scope,collectorSha256:String(p.collectorSha256),material:String(p.material),plant:String(p.plant)});
 }else if(r.omittedMaterial!==null)return fail();
 return {s,r,seal,gi,prices,omitted};
}
export function readTb7000ScopedCoal(book:XLSX.WorkBook,c:ScopedCoalReceipt):VerifiedScopedCoal{
 const {scope}=c,{s,gi,prices,omitted}=readTb7000ScopedReceipt(c);
 const y=scope.fiscalYear,m=scope.fiscalPeriod,key=y*100+m,deduct=gi.rule==='LOW_NET_OF_MEDIUM_GI';
 const source=book.Sheets['Batu bara'],input=book.Sheets['DMO Approved Inputs'],native=book.Sheets.DMO_SAP_SOURCE,gh=book.Sheets.GHoPO;
 const equal=(sheet:XLSX.WorkSheet,cell:string,v:Prisma.Decimal,tolerance='0')=>{
   if(decimal(sheet[cell]?.v).sub(v).abs().gt(tolerance))fail();
 };
 const formula=(sheet:XLSX.WorkSheet,cell:string,expr:string)=>{if(sheet[cell]?.f!==expr)fail();};
 if(!source?.['!ref']||!gh||!input?.['!ref']||!native?.['!ref'])return fail();
 const end=XLSX.utils.decode_range(source['!ref']).e.r+1;
 if(end>10000||XLSX.utils.decode_range(input['!ref']).e.r!==(omitted?1:2)||
    XLSX.utils.decode_range(native['!ref']).e.r!==(omitted?1:2))return fail();
 const anchors=Array.from({length:end},(_,i)=>i+1).filter(n=>material(source['A'+n]?.v));
 const rows=new Map(materials.map(mat=>{
   const block=anchors.filter(n=>material(source['A'+n]?.v)===mat);
   if(block.length!==1)return fail();
   const a=block[0],next=anchors.find(n=>n>a)??end+1;
   const selected=Array.from({length:next-a-1},(_,i)=>a+i+1).filter(n=>dateMonths(source['B'+n]?.v,y,m));
   if(selected.length!==1||[29,30].includes(selected[0]))return fail();
   return [mat,{anchor:a,row:selected[0]}];
 }));
 const lowRow=rows.get(low)!.row,mediumRow=rows.get(medium)!.row;
 const refs=readFinal7000CoalReferences(gh);
 if(!refs||refs[0]!==lowRow||refs[1]!==mediumRow)return fail();
 const values=new Map<string,{n:number;q:Prisma.Decimal;a:Prisma.Decimal;price:Prisma.Decimal}>();
 for(let n=2;n<=(omitted?2:3);n++){
   const code=material(native['D'+n]?.v),p=prices.get(code),mark=rows.get(code);
   if(!p||!mark||values.has(code)||native['A'+n]?.v!=='7000'||native['B'+n]?.v!==y||native['C'+n]?.v!==m||
      native['F'+n]?.v!=='TON'||native['H'+n]?.v!=='IDR'||typeof native['I'+n]?.v!=='string'||
      !native['I'+n].v.startsWith('KOB1 ')||!native['I'+n].v.includes(s.sourceSha256)||
      material(input['A'+n]?.v)!==code||!eqMonth(input['B'+n]?.v,source['B'+mark.row]?.v)||input['C'+n]?.v!==key||
      input['G'+n]?.v!==p.reference||input['H'+n]?.v!==native['I'+n]?.v)return fail();
   for(const col of 'ABCDEFGH')if(input[col+n]?.f)return fail();
   for(const col of 'ABCDEFGHI')if(native[col+n]?.f)return fail();
   const q=decimal(native['E'+n]?.v),a=decimal(native['G'+n]?.v);
   if(q.lte(0)||a.lte(0))return fail();
   equal(input,'D'+n,q); equal(input,'E'+n,a); equal(input,'F'+n,p.price);
   values.set(code,{n,q,a,price:p.price});
 }
 const full=values.get(low)!;
 const mediumQty=deduct?values.get(medium)!.q:D(0);
 const removed=deduct?money(full.a.div(full.q).mul(mediumQty)):D(0);
 const note=book.Sheets['DMO Verified No GI'];
 if(omitted){
   const p=record(s.dmoNoProductionGi);
   if(!note||note.B2?.v!==key||note.C2?.v!==p.material||String(note.D2?.v)!==p.plant||
     note.E2?.v!==p.kob1Sha256||note.F2?.v!==p.m1Sha256||note.G2?.v!==p.mb51Sha256||note.H2?.v!==s.inputsSha256)return fail();
   for(const col of 'CDEFGHI')if(source[col+mediumRow]?.v!=null||source[col+mediumRow]?.f)return fail();
 }else if(note)return fail();
 const lowInput=full.n;
 formula(source,'D29',"'DMO Approved Inputs'!E"+lowInput+"/'DMO Approved Inputs'!D"+lowInput);
 equal(source,'D29',full.a.div(full.q),'0.000001');
 if(deduct){
   if(removed.lte(0)||full.q.lte(mediumQty))return fail();
   formula(source,'D30','ROUND(D29*C'+mediumRow+',2)');equal(source,'D30',removed);
   formula(gh,'L6',"-'Batu bara'!D30/1000");formula(gh,'D19','L3+L6');
   const offset=gh.L6?.v;
   if(typeof offset!=='number'||!money(D(offset).mul(1000)).eq(removed.neg()))return fail();
 }else{
   if(source.D30?.f||source.D30?.v!=null||gh.L6?.f||(gh.L6?.v!=null&&gh.L6.v!==0))return fail();
   formula(gh,'D19','L3');
 }
 const l3=gh.L3?.v??0,d19=gh.D19?.v;
 if(typeof l3!=='number'||!Number.isFinite(l3)||typeof d19!=='number'||!Number.isFinite(d19)||
    !money(D(d19).sub(l3).mul(1000)).eq(removed.neg()))return fail();
 const active=[...values.entries()].map(([mat,{n,q,a,price}])=>{
   const {anchor,row}=rows.get(mat)!;
   if(source['E'+row]?.v!=null||source['F'+row]?.v!=null||source['E'+row]?.f||source['F'+row]?.f)return fail();
   const netQty=mat===low?q.sub(mediumQty):q,netAmount=mat===low?a.sub(removed):a;
   const coal=money(netQty.mul(price)),inbound=netAmount.sub(coal);
   if(coal.lte(0)||inbound.lt(0))return fail();
   for(const [col,src] of [['C','D'],['D','E'],['G','F']]){
     const expr=`IF(AND(SUBSTITUTE('DMO Approved Inputs'!$A$${n},"-","")=SUBSTITUTE($A$${anchor},"-",""),'DMO Approved Inputs'!$B$${n}=B${row},'DMO Approved Inputs'!$C$${n}=${key}),'DMO Approved Inputs'!${src}${n},NA())`;
     formula(source,col+row,expr+(deduct&&mat===low?(col==='C'?'-C'+mediumRow:col==='D'?'-D30':''):''));
   }
   formula(source,'H'+row,`ROUND(C${row}*G${row},2)`);formula(source,'I'+row,`D${row}-H${row}`);
   for(const [col,v] of [['C',netQty],['D',netAmount],['G',price],['H',coal],['I',inbound]] as const)
     equal(source,col+row,v,col==='C'?'0.000001':'0.00001');
   return {row,coal,inbound};
 });
 for(const [cell,part] of [['B6','coal'],['B7','inbound']] as const)
   equal(gh,cell,active.reduce((sum,x)=>sum.add(x[part]),D(0)).div(1000),'0.000005');
 return {active,lowRow,mediumRow,omitted,deducted:removed};
}
