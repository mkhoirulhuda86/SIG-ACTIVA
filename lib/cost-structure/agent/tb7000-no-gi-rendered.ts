import {createHash} from 'node:crypto';
import * as XLSX from 'xlsx';
import {Prisma} from '@prisma/client';
import {readFinal7000CoalReferences} from '../parsers/company-7000-final-references';
import type {TbJobScope} from './tb-protocol';

export const VERIFIED_NO_GI_COAL:unique symbol=Symbol('VERIFIED_NO_GI_COAL');
export type VerifiedNoGiCoal={lowRow:number;mediumRow:number;quantity:Prisma.Decimal;sapAmount:Prisma.Decimal;unitPrice:Prisma.Decimal};
const digest=/^[a-f0-9]{64}$/;
const LOW='112-100-0009', MEDIUM='112-100-0010';
const material=(x:unknown)=>typeof x==='string'?x.trim().replaceAll('-',''):'';
const october=(x:unknown)=>typeof x==='string'&&['oct','okt','october','oktober'].includes(x.trim().toLowerCase());
const canonical=(x:unknown):unknown=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?
 Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical((x as Record<string,unknown>)[k])])):x;
function fail():never{throw new Error('Excel DMO tidak cocok dengan bukti no-GI asli dan periode job TB 7000.');}

/** Reader for output of the pinned private Python assembler. The optional
 * receipt must be actual stdout of the pinned Node verifier, never a request field. */
export function readTb7000VerifiedNoGiCoal(book:XLSX.WorkBook,scope:TbJobScope,form:unknown,receipt:unknown):VerifiedNoGiCoal{
 const record=(x:unknown)=>x&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,unknown>:fail();
 const s=record(form),r=record(receipt),p=record(s.dmoNoProductionGi),gi=record(s.giCorrection);
 const f=record(s.scope),ps=record(p.scope);
 const {inputsSha256:_,...unsigned}=s;
 const computed=createHash('sha256').update(JSON.stringify(canonical(unsigned))).digest('hex');
 const exactScope=(x:Record<string,unknown>)=>x.companyCode==='7000'&&x.fiscalYear===2026&&x.fiscalPeriod===10;
 if(!exactScope(scope)||!exactScope(f)||!exactScope(ps)||s.jobId!==p.jobId||
    typeof s.jobId!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s.jobId)||
    ![s.sourceSha256,s.inputsSha256,p.m1Sha256,p.mb51Sha256].every(x=>typeof x==='string'&&digest.test(x))||
    Object.keys(r).length!==3||computed!==s.inputsSha256||
    r.sourceSha256!==s.sourceSha256||r.inputsSha256!==s.inputsSha256||r.dmoNoProductionGiVerifiedSha256!==s.inputsSha256||
    p.sourceSha256!==s.sourceSha256||p.kob1Sha256!==s.sourceSha256||p.material!==MEDIUM||p.plant!=='7702'||
    p.kob1DetailRows!==0||p.m1NonzeroRows!==0||gi.rule!=='NO_GI_CORRECTION'||!Array.isArray(s.prices)||s.prices.length!==1)fail();
 const price=record(s.prices[0]);
 if(material(price.material)!==material(LOW)||price.unit!=='IDR/TON'||typeof price.price!=='string'||!/^[1-9]\d{0,9}\.\d{4}$/.test(price.price))fail();
 const source=book.Sheets['Batu bara'],input=book.Sheets['DMO Approved Inputs'],note=book.Sheets['DMO Verified No GI'];
 if(!source||!input||!note||!source['!ref']||!book.Sheets.GHoPO||
    note.C2?.v!==MEDIUM||note.B2?.v!==202610||String(note.D2?.v)!=='7702'||
    note.E2?.v!==s.sourceSha256||note.F2?.v!==p.m1Sha256||note.G2?.v!==p.mb51Sha256||note.H2?.v!==s.inputsSha256)fail();
 const anchors=new Map<string,number>(), boundaries:number[]=[];
 const max=XLSX.utils.decode_range(source['!ref']).e.r+1;
 for(let i=1;i<=max;i++){
  const code=material(source['A'+i]?.v);
  if(/^\d{10}$/.test(code))boundaries.push(i);
  if(code!==material(LOW)&&code!==material(MEDIUM))continue;
  if(anchors.has(code))fail();
  anchors.set(code,i);
 }
 const monthRow=(code:string)=>{
  const start=anchors.get(material(code));if(start===undefined) return fail();
  const end=Math.min(...boundaries.filter(x=>x>start),max+1);
  const values=Array.from({length:end-start-1},(_,i)=>i+start+1).filter(i=>october(source['B'+i]?.v));
  return values.length===1?values[0]:fail();
 };
 const lowRow=monthRow(LOW),mediumRow=monthRow(MEDIUM);
 if(note.I2?.v!==anchors.get(material(MEDIUM))||note.J2?.v!==mediumRow)fail();
 let refs;
 try{refs=readFinal7000CoalReferences(book.Sheets.GHoPO);}catch{return fail();}
 if(!refs||refs[0]!==lowRow||refs[1]!==mediumRow)fail();
 for(const col of 'CDEFGHI'){
  const cell=source[col+mediumRow];
  if(cell?.v!=null||cell?.f)fail();
 }
 const native=book.Sheets.DMO_SAP_SOURCE;
 if(!native||native.A2?.v!=='7000'||native.B2?.v!==2026||native.C2?.v!==10||native.D2?.v!==LOW||
    native.F2?.v!=='TON'||native.H2?.v!=='IDR'||typeof native.I2?.v!=='string'||!native.I2.v.includes(String(s.sourceSha256))||
    (native.D3?.v!=null&&native.D3.v!=='')||input.A2?.v!==LOW||input.B2?.v!==source['B'+lowRow]?.v||input.C2?.v!==202610)fail();
 const number=(x:unknown)=>{
  if(!['string','number'].includes(typeof x)||!/^\d{1,16}(?:\.\d{1,12})?$/.test(String(x)))return fail();
  return new Prisma.Decimal(String(x));
 };
 const quantity=number(native.E2?.v),sapAmount=number(native.G2?.v),unitPrice=number(price.price);
 const coal=quantity.mul(unitPrice).toDecimalPlaces(2,Prisma.Decimal.ROUND_HALF_UP);
 const inbound=sapAmount.sub(coal);
 if(quantity.lte(0)||sapAmount.lte(0)||inbound.lt(0)||!number(input.D2?.v).eq(quantity)||
    !number(input.E2?.v).eq(sapAmount)||!number(input.F2?.v).eq(unitPrice)||
    !number(source['C'+lowRow]?.v).eq(quantity)||!number(source['D'+lowRow]?.v).eq(sapAmount)||
    !number(source['G'+lowRow]?.v).eq(unitPrice)||
    !number(source['H'+lowRow]?.v).toDecimalPlaces(2).eq(coal)||
    !number(source['I'+lowRow]?.v).toDecimalPlaces(2).eq(inbound))fail();
 return {lowRow,mediumRow,quantity,sapAmount,unitPrice};
}
