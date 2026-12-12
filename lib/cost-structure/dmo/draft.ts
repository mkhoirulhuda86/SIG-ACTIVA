import * as XLSX from 'xlsx';
import { matchesNativeTbFiscalScope } from '../agent/tb-workbook-period';
import { matchesNettedCoalReference } from '../adjustments/coal-reference';
import { Prisma } from '@prisma/client';

export const DMO_SOURCE_SHEET='DMO_SAP_SOURCE';
export const DMO_SOURCE_HEADERS=['Company Code','Fiscal Year','Fiscal Period','Material','Quantity','Quantity Unit','SAP Amount','Currency','SAP Report Reference'] as const;
export type DmoScope={companyCode:'7000';fiscalYear:number;fiscalPeriod:number};
export type DmoSource={material:string;quantityTon:string;sapAmount:string;reportReference:string;sourceRow:number};
export type DmoDraftInput={material:string;priceIdrPerTon:string;reference:string;sourceJobId:string;sourceSha256:string};
const ZERO=BigInt(0), PRICE_SCALE=4, PRODUCT_TO_CENTS=BigInt(100000000), HALF_PRODUCT_TO_CENTS=BigInt(50000000);
const materialId=/^(?:\d{3}-\d{3}-\d{4}|\d{10})$/;
const digest=/^[a-f0-9]{64}$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const clean=(s:string)=>s.trim().replace(/[\u0000-\u001f\u007f]/g,'');
export const sameDmoMaterial=(v:string)=>v.replaceAll('-','');
function decimal(v:unknown,whole:number,scale:number){
 const text=typeof v==='number'&&Number.isFinite(v)?String(v):typeof v==='string'?v.trim():'';
 if(!new RegExp('^(?:0|[1-9]\\d{0,'+(whole-1)+'})(?:\\.\\d{1,'+scale+'})?$').test(text))return null;
 const [u,f='']=text.split('.');
 return {scaled:BigInt(u+f.padEnd(scale,'0')),text};
}
function fmt(v:bigint,scale:number){const s=v.toString().padStart(scale+1,'0');return s.slice(0,-scale)+'.'+s.slice(-scale);}
export function parseDmoDraft(v:unknown):DmoDraftInput|null{
 if(!v||typeof v!=='object'||Array.isArray(v))return null;
 const x=v as Record<string,unknown>;
 if(Object.keys(x).some(k=>!['material','priceIdrPerTon','reference','sourceJobId','sourceSha256'].includes(k)))return null;
 if(typeof x.material!=='string'||!materialId.test(x.material)||typeof x.reference!=='string'||typeof x.sourceJobId!=='string'||!uuid.test(x.sourceJobId)||typeof x.sourceSha256!=='string'||!digest.test(x.sourceSha256))return null;
 const reference=clean(x.reference);
 const price=typeof x.priceIdrPerTon==='string'?decimal(x.priceIdrPerTon.trim().replace(',','.'),10,PRICE_SCALE):null;
 if(reference.length<5||reference.length>160||!price||price.scaled<=ZERO)return null;
 return {material:x.material,priceIdrPerTon:fmt(price.scaled,PRICE_SCALE),reference,sourceJobId:x.sourceJobId,sourceSha256:x.sourceSha256};
}
export function readVerifiedDmoSources(bytes:Uint8Array,scope:DmoScope):DmoSource[]{
 if(scope.companyCode!=='7000'||!matchesNativeTbFiscalScope(Uint8Array.from(bytes),scope))throw new Error('Periode laporan TB tidak cocok.');
 const w=XLSX.read(Uint8Array.from(bytes),{type:'array',bookVBA:true,cellFormula:true});
 if(w.vbaraw)throw new Error('Workbook dengan macro tidak dapat digunakan untuk input DMO.');
 const summaries=w.SheetNames.filter(n=>n.trim().toUpperCase()==='GHOPO');
 if(summaries.length===1){
  const sheet=w.Sheets[summaries[0]];
  const displayToIdr=(label:string)=>{
   const find=XLSX.utils.sheet_to_json<unknown[]>(sheet,{header:1,range:'A1:B100',defval:null,raw:true})
    .filter(row=>typeof row[0]==='string'&&row[0].trim().toUpperCase().replace(/\s+/g,' ')===label);
   const v=find[0]?.[1];
   return find.length===1&&typeof v==='number'&&Number.isFinite(v)?new Prisma.Decimal(v).mul(1000).toDecimalPlaces(2).toFixed(2):undefined;
  };
  if(matchesNettedCoalReference(displayToIdr('BATU BARA'),displayToIdr('BATU BARA INBOUND')))throw new Error('Ringkasan workbook sudah memuat koreksi Batubara R1; jangan masukkan ulang.');
 }
 const links=w.SheetNames.filter(n=>n.trim().toUpperCase()===DMO_SOURCE_SHEET);
 if(links.length!==1)throw new Error('Arsip belum memiliki bukti SAP batubara bulanan yang memuat periode, material, tonase dan nominal.');
 const sheet=w.Sheets[links[0]],ref=sheet['!ref'];
 if(!ref)throw new Error('Bukti SAP batubara kosong.');
 const range=XLSX.utils.decode_range(ref);
 if(range.s.r!==0||range.s.c!==0||range.e.c!==DMO_SOURCE_HEADERS.length-1||range.e.r>50)throw new Error('Format bukti SAP batubara tidak dikenal.');
 const raw=(r:number,c:number)=>{
  const cell=sheet[XLSX.utils.encode_cell({r,c})];
  if(cell?.f||cell?.F)throw new Error('Bukti SAP membutuhkan nilai sumber, bukan rumus atau tautan.');
  return cell?.v;
 };
 if(DMO_SOURCE_HEADERS.some((header,c)=>raw(0,c)!==header))throw new Error('Kolom bukti SAP batubara tidak lengkap.');
 const found=new Set<string>(),out:DmoSource[]=[];
 for(let r=1;r<=range.e.r;r++){
  const v=DMO_SOURCE_HEADERS.map((_,c)=>raw(r,c));if(v.every(s=>s===undefined||s===null||s===''))continue;
  const [company,year,month,material,qty,unit,amount,currency,evidence]=v;
  if(String(company)!=='7000'||String(year)!==String(scope.fiscalYear)||String(month).padStart(2,'0')!==String(scope.fiscalPeriod).padStart(2,'0'))throw new Error('Bukti SAP berisi company atau periode berbeda.');
  const q=decimal(qty,9,6),a=decimal(amount,16,2);
  if(typeof material!=='string'||!materialId.test(material)||unit!=='TON'||currency!=='IDR'||!q||q.scaled<=ZERO||!a||a.scaled<=ZERO)throw new Error('Material, tonase asli, atau nominal SAP tidak valid.');
  if(typeof evidence!=='string'||clean(evidence)!==evidence||evidence.length<5||evidence.length>160)throw new Error('Referensi laporan SAP wajib ada per material.');
  const key=sameDmoMaterial(material);if(found.has(key))throw new Error('Material ganda pada bukti SAP batubara.');found.add(key);
  out.push({material,quantityTon:fmt(q.scaled,6),sapAmount:fmt(a.scaled,2),reportReference:evidence,sourceRow:r+1});
 }
 if(!out.length)throw new Error('Belum ada material dengan bukti SAP positif untuk periode tersebut.');
 return out;
}
export function calculateDmoDraft(scope:DmoScope,source:DmoSource,input:DmoDraftInput){
 if(scope.companyCode!=='7000'||!Number.isInteger(scope.fiscalYear)||scope.fiscalYear<2000||scope.fiscalYear>2100||!Number.isInteger(scope.fiscalPeriod)||scope.fiscalPeriod<1||scope.fiscalPeriod>12)throw new Error('Company atau periode DMO tidak valid.');
 if(sameDmoMaterial(source.material)!==sameDmoMaterial(input.material))throw new Error('Material tidak cocok dengan bukti SAP.');
 const q=decimal(source.quantityTon,9,6),a=decimal(source.sapAmount,16,2),p=decimal(input.priceIdrPerTon,10,PRICE_SCALE);
 if(!q||!a||!p||[q,a,p].some(v=>v.scaled<=ZERO))throw new Error('Harga DMO, jumlah ton, dan total SAP wajib lebih dari nol.');
 // Currency at the cent; round half-up only once and use the remainder for landed cost.
 const dmo=(q.scaled*p.scaled+HALF_PRODUCT_TO_CENTS)/PRODUCT_TO_CENTS;
 if(dmo<=ZERO||dmo>a.scaled)throw new Error('Nilai DMO harus positif dan tidak boleh melebihi total nominal SAP.');
 return {scope,material:source.material,quantityTon:fmt(q.scaled,6),sapAmount:fmt(a.scaled,2),
  priceIdrPerTon:fmt(p.scaled,PRICE_SCALE),dmoAmount:fmt(dmo,2),landedAmount:fmt(a.scaled-dmo,2),incrementalTotal:'0.00',
  provenance:{origin:'MANUAL_DMO_PRICE' as const,reference:input.reference,sourceJobId:input.sourceJobId,sourceSha256:input.sourceSha256,sheet:DMO_SOURCE_SHEET,row:source.sourceRow,reportReference:source.reportReference},
  previewOnly:true as const};
}
