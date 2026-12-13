import * as XLSX from 'xlsx';
import { Prisma } from '@prisma/client';
import { GI_REASON_PREFIX,giInputs } from '../dmo/gi-archive';
import { DMO_SOURCE_SHEET } from '../dmo/draft';
import type { DmoSource } from '../dmo/draft';
import type { DesktopMaster } from './desktop-workbook';

type D = Prisma.Decimal;
export type NativeCell = {sheet:string;cell:string;formula:string;value:string};
type SummaryChange = {group:string;code:string;amount:D;row:number};
const d=(v:string|number)=>new Prisma.Decimal(v);
const rx=(v:string)=>v.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const q=(name:string)=>"'" + name.replace(/'/g,"''") + "'";
const normalize=(v:unknown)=>typeof v==='string'?v.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g,''):'';
const near=(a:D,b:D,epsilon='0.02')=>a.sub(b).abs().lte(epsilon);

/** A template path, not a generic formula evaluator. Keep raw TB/GL data and
 * existing workbook layout intact. When an input doesn't name a GL, apply it
 * to the selected subtotal rather than attributing it to a made-up account. */
export function planNative7000Revision(
 workbook:XLSX.WorkBook,master:DesktopMaster,changes:SummaryChange[],
 hppGroupRow:number|undefined,
){
 const summary=workbook.Sheets.GHoPO;
 if(master.scope.companyCode!=='7000'||!summary) return [];
 const expected:Record<string,string>={B19:'totalhpp',B32:'totaladum',B44:'totalperniagaan'};
 for(const [address,label] of Object.entries(expected))
   if(normalize(summary['A'+address.slice(1)]?.v)!==label||!summary[address]?.f)
     throw new Error('Format ringkasan GHoPO belum dikenali untuk revisi.');
 const edits=new Map<string,NativeCell>(), tab=q('TB Revisi SIG Activa');
 function read(sheet:string,cell:string){
   const v=workbook.Sheets[sheet]?.[cell]?.v;
   if(typeof v!=='number'||!Number.isFinite(v))throw new Error('Nilai sumber revisi Excel tidak dapat dibaca: '+sheet+'!'+cell);
   return d(v);
 }
 function formula(sheet:string,cell:string){
   const f=workbook.Sheets[sheet]?.[cell]?.f;
   if(typeof f!=='string'||!f)throw new Error('Rumus sumber revisi Excel tidak ditemukan: '+sheet+'!'+cell);
   return f;
 }
 function put(sheet:string,cell:string,f:string,value:D){
   edits.set(sheet+'!'+cell,{sheet,cell,formula:f,value:value.toSignificantDigits(15).toString()});
 }
 const add=(sheet:string,cell:string,expression:string,delta:D)=>put(sheet,cell,
   '('+formula(sheet,cell)+')+('+expression+')',read(sheet,cell).add(delta));
 const cached=(sheet:string,cell:string,delta:D)=>put(sheet,cell,formula(sheet,cell),read(sheet,cell).add(delta));
 const get=(group:string,code:string)=>changes.find(c=>c.group===group&&c.code===code&&!c.amount.isZero());
 const total=(group:string)=>changes.filter(c=>c.group===group).reduce((sum,c)=>sum.add(c.amount),d(0));
 const deltaFor=(c:SummaryChange)=>tab+'!D'+c.row;
 const coal=get('HPP','H04'), inbound=get('HPP','H05');
 let nativeCoal=false;
 // A confirmed GI correction carries a paired adjustment and an explicit IDR
 // price. Compute gross removal from proof, not by dividing an H04 delta by
 // price (that would silently shift tonnage when the accountant edits the price).
 const marked=master.adjustments.filter(a=>a.reason.startsWith(GI_REASON_PREFIX));
 if(marked.length){
   const scope={companyCode:'7000' as const,fiscalYear:master.scope.fiscalYear,fiscalPeriod:master.scope.fiscalPeriod};
   const matching=marked.length===2&&marked.every(a=>a.groupCode==='HPP'&&a.impactKind==='HPP_BASIS_AND_NATURE'&&
      a.reason===marked[0].reason&&a.reference===marked[0].reference)&&new Set(marked.map(a=>a.natureCode)).size===2&&
      marked.some(a=>a.natureCode==='H04')&&marked.some(a=>a.natureCode==='H05');
   const price=marked[0].reason.slice(GI_REASON_PREFIX.length);
   if(!matching||!/^[1-9]\d{0,9}\.\d{4}$/.test(price)||!workbook.Sheets[DMO_SOURCE_SHEET])
      throw new Error('Bukti pasangan koreksi DMO untuk revisi tidak lengkap.');
   const sheet=workbook.Sheets[DMO_SOURCE_SHEET];
   const sources=XLSX.utils.sheet_to_json<unknown[]>(sheet,{header:1,raw:true}).slice(1).map((v,i)=>{
    if(String(v[0])!=='7000'||Number(v[1])!==scope.fiscalYear||Number(v[2])!==scope.fiscalPeriod||v[5]!=='TON'||v[7]!=='IDR')
      throw new Error('Periode, unit, atau mata uang bukti koreksi GI berubah.');
    return {material:String(v[3]),quantityTon:String(v[4]),sapAmount:String(v[6]),reportReference:String(v[8]),sourceRow:i+2} satisfies DmoSource;
   });
   const reconciled=giInputs(workbook,scope,sources),s='Batu bara';
   const quantity=read(s,'C14').sub(read(s,'C22')), nominal=read(s,'D14').mul(quantity).div(read(s,'C14'));
   const rawCoal=quantity.mul(price),rawInbound=nominal.sub(rawCoal);
   const planH04=changes.find(c=>c.group==='HPP'&&c.code==='H04'),planH05=changes.find(c=>c.group==='HPP'&&c.code==='H05');
   if(!planH04||!planH05||!near(d(reconciled.previousSplit.dmoAmount).add(planH04.amount),rawCoal)||
      !near(d(reconciled.previousSplit.landedAmount).add(planH05.amount),rawInbound)||
      !near(planH04.amount.add(planH05.amount),nominal.sub(read(s,'D14'))))
      throw new Error('Dampak revisi tidak sama dengan hasil koreksi GI dan harga.');
   const quantityOriginal=read(s,'C14').toString(),nominalOriginal=read(s,'D14').toString();
   put(s,'C14',quantityOriginal+'-C22',quantity);
   put(s,'D14',nominalOriginal+'*(C14/'+quantityOriginal+')',nominal);
   // Keep the original E/F inputs for audit when the rate is unchanged.
   if(!read(s,'G14').toDecimalPlaces(4).eq(price))put(s,'G14',price,d(price));
   put(s,'H14',formula(s,'H14'),rawCoal);put(s,'I14',formula(s,'I14'),rawInbound);
   const changesOfBasis=[['C27',quantity.sub(read(s,'C14'))],['D27',nominal.sub(read(s,'D14'))],
     ['H27',rawCoal.sub(read(s,'H14'))],['I27',rawInbound.sub(read(s,'I14'))]] as const;
   for(const [cell,x] of changesOfBasis)cached(s,cell,x);
   put('GHoPO','L6','('+deltaFor(planH04)+'+'+deltaFor(planH05)+')/1000',planH04.amount.add(planH05.amount).div(1000));
   cached('GHoPO','B6',rawCoal.sub(read(s,'H14')).div(1000));
   cached('GHoPO','B7',rawInbound.sub(read(s,'I14')).div(1000));
   nativeCoal=true;
 }

 // Material-level provenance is verified for this original November Low Cal
 // input only. Other months use subgroup effects unless a material is known.
 if(!nativeCoal&&coal&&inbound&&coal.amount.isNegative()&&inbound.amount.isNegative()&&
   master.scope.fiscalYear===2026&&master.scope.fiscalPeriod===11&&workbook.Sheets['Batu bara']){
   const s='Batu bara', c=workbook.Sheets[s];
   const trustedLayout=normalize(c.B14?.v)==='nov'&&normalize(c.A4?.v)==='1121000009'&&
      !c.C14?.f&&!c.D14?.f&&typeof c.C14?.v==='number'&&c.C14.v>0&&typeof c.D14?.v==='number'&&c.D14.v>0&&
      typeof c.C22?.v==='number'&&c.C22.v>0&&c.G14?.f==='E14*F14'&&
      summary.B6?.f==="('Batu bara'!H14+'Batu bara'!H22)/1000"&&summary.B7?.f==="('Batu bara'!I14+'Batu bara'!I22)/1000";
   const referenceMatches=trustedLayout&&
     near(coal.amount.neg(),read(s,'C22').mul(read(s,'G14')))&&
     near(coal.amount.add(inbound.amount).neg(),read(s,'C22').mul(read(s,'D14').div(read(s,'C14'))));
   if(referenceMatches){
     const unit=read(s,'G14'), ledgerNet=coal.amount.add(inbound.amount);
     const baseQty=read(s,'C14'), baseNominal=read(s,'D14');
     const deltaQty=coal.amount.div(unit).toDecimalPlaces(3);
     if(!near(deltaQty.neg(),read(s,'C22'),'0.0000001'))throw new Error('Tonase koreksi tidak cocok dengan kertas kerja.');
     const net=baseNominal.div(baseQty).mul(deltaQty), coalRaw=unit.mul(deltaQty), inboundRaw=net.sub(coalRaw);
     if(!near(net,ledgerNet)||!near(coalRaw,coal.amount)||!near(inboundRaw,inbound.amount))
       throw new Error('Koreksi nominal batubara tidak cocok dengan rekonsiliasi tonase.');
     const quantity=read(s,'C14').add(deltaQty), nominal=read(s,'D14').add(net);
     if(quantity.isNegative()||nominal.isNegative())throw new Error('Koreksi batubara melebihi sumber.');
     put(s,'C14',baseQty.toString()+'+ROUND('+deltaFor(coal)+'/G14,3)',quantity);
     const stockBasis=baseNominal.toString()+'/('+baseQty.toString()+')*(C14-'+baseQty.toString()+')';
     const ledgerBasis=deltaFor(coal)+'+'+deltaFor(inbound);
     put(s,'D14',baseNominal.toString()+'+IF(ABS(('+stockBasis+')-('+ledgerBasis+'))<0.005,'+stockBasis+','+ledgerBasis+')',nominal);
     cached(s,'H14',coalRaw);cached(s,'I14',inboundRaw);
     for(const [cell,delta] of [['C27',deltaQty],['D27',net],['H27',coalRaw],['I27',inboundRaw]] as const)
       cached(s,cell,delta);
     put('GHoPO','L6','('+deltaFor(coal)+'+'+deltaFor(inbound)+')/1000',ledgerNet.div(1000));
     cached('GHoPO','B6',coalRaw.div(1000));cached('GHoPO','B7',inboundRaw.div(1000));
     nativeCoal=true;
   }
 }
 const rowFor=(c:SummaryChange)=>{
   const m=/^([HN])(\d{2})$/.exec(c.code);
   if(!m)throw new Error('Subgrup belum punya tautan ke template GHoPO: '+c.code);
   const pos=Number(m[2]), row=c.group==='HPP'&&m[1]==='H'&&pos>=1&&pos<=16?pos+2:
     c.group==='ADUM'&&m[1]==='N'&&pos>=1&&pos<=9?pos+22:
     c.group==='PASAR'&&m[1]==='N'&&pos>=1&&pos<=9?pos+34:0;
   if(!row||!summary['A'+row]||(!summary['B'+row]&&row!==43))throw new Error('Baris subgrup GHoPO tidak tersedia: '+c.code);
   const label=master.natures.find(n=>n.groupCode===c.group&&n.natureCode===c.code)?.natureLabel;
   const alias:Record<string,string>={umumadmkantor:'urusanumumdanadministrasikantor'};
   if(label&&normalize(summary['A'+row].v)!==normalize(label)&&normalize(summary['A'+row].v)!==alias[normalize(label)])
     throw new Error('Label subgrup tidak cocok dengan template GHoPO: '+c.code);
   return row;
 };
 for(const c of changes){
   if(c.amount.isZero())continue;
   const row=rowFor(c), adr='B'+row, delta=c.amount.div(1000);
   if(c.group==='HPP'&&c.code==='H16') cached('GHoPO',adr,delta);
   else if(!(c.group==='HPP'&&nativeCoal&&['H04','H05'].includes(c.code))){
     if(row===43&&summary[adr]?.v==null)put('GHoPO',adr,deltaFor(c)+'/1000',delta);
     else add('GHoPO',adr,deltaFor(c)+'/1000',delta);
   }
   const prior=summary['E'+row]?.v;
   if(typeof prior==='number'&&prior!==0&&summary['F'+row]?.f)
     cached('GHoPO','F'+row,delta.div(prior).mul(100));
   if(typeof summary['G'+row]?.v==='number'&&summary['G'+row]?.f)
     cached('GHoPO','G'+row,delta.neg());
 }
 const hpp=total('HPP'), adm=total('ADUM'), pasar=total('PASAR');
 if(!hpp.isZero()){
   if(!hppGroupRow)throw new Error('Total kategori HPP tidak memiliki jejak revisi.');
   const rest=tab+'!D'+hppGroupRow+'/1000';
   const sumCoal=nativeCoal?(coal?.amount??d(0)).add(inbound?.amount??d(0)).div(1000):d(0);
   add('GHoPO','D19',nativeCoal?'L6+('+rest+'-L6)':rest,hpp.div(1000));
   cached('GHoPO','I19',hpp.div(1000));cached('GHoPO','B19',hpp.div(1000));
   if(nativeCoal&&!sumCoal.isZero()){
      cached('GHoPO','L19',sumCoal);
      cached('GHoPO','L54',sumCoal);
   }
 }
 const other=adm.add(pasar);
 if(!adm.isZero())cached('GHoPO','B32',adm.div(1000));
 if(!pasar.isZero())cached('GHoPO','B44',pasar.div(1000));
 if(!other.isZero()){
   cached('GHoPO','B54',other.div(1000));
   if(typeof summary.B55?.v==='number')cached('GHoPO','B55',other.neg().div(1000));
 }
 const hppBreakout=changes.filter(c=>c.group==='HPP'&&/^H(0[1-9]|1[0-4])$/.test(c.code))
    .reduce((a,c)=>a.add(c.amount),d(0));
 if(!hppBreakout.isZero())cached('GHoPO','D21',hppBreakout.div(1000));
 return Array.from(edits.values());
}

export function patchNativeSheet(xml:string,cells:NativeCell[],escape:(v:string)=>string){
 const root=/<([A-Za-z][A-Za-z0-9_-]*:)?worksheet\b([^>]*)>/.exec(xml);
 const prefix=root?.[1]??'';
 const nsAttribute=prefix?'xmlns:'+prefix.slice(0,-1):'xmlns';
 if(!root||!new RegExp('(?:^|\\s)'+rx(nsAttribute)+'="http://schemas.openxmlformats.org/spreadsheetml/2006/main"').test(root[2]))
   throw new Error('Namespace worksheet Excel tidak dikenali.');
 const cellTag=prefix+'c',rowTag=prefix+'row',formulaTag=prefix+'f',valueTag=prefix+'v';
 for(const {cell,formula,value} of cells){
   const re=new RegExp('<'+cellTag+'\\b(?=[^>]*\\br="'+rx(cell)+'")([^>]*?)(?:\\s*/>|>([\\s\\S]*?)</'+cellTag+'>)','g');
   let n=0;
   xml=xml.replace(re,(_full,attrs:string,inside:string|undefined)=>{
     n++;
     if(inside && new RegExp('<'+prefix+'(?:is|extLst)\\b').test(inside))
       throw new Error('Sel bukan angka atau bentuk sel tidak didukung: '+cell);
     return '<'+cellTag+attrs.replace(/\s+t="[^"]*"/g,'')+'><'+formulaTag+'>'+escape(formula)+
       '</'+formulaTag+'><'+valueTag+'>'+value+'</'+valueTag+'></'+cellTag+'>';
   });
   if(!n && (cell==='L6'||cell==='B43')){
     const position=XLSX.utils.decode_cell(cell);
     const row=new RegExp('<'+rowTag+'\\b(?=[^>]*\\br="'+(position.r+1)+'")[^>]*>[\\s\\S]*?</'+rowTag+'>','g');
     xml=xml.replace(row,x=>{
       n++;
       const cellStart=new RegExp('<'+cellTag+'\\b[^>]*\\br="([A-Z]+\\d+)"','g');
       const nextCell=Array.from(x.matchAll(cellStart)).find(m=>XLSX.utils.decode_cell(m[1]).c>position.c);
       const at=nextCell?.index??x.lastIndexOf('</'+rowTag+'>');
       return x.slice(0,at)+'<'+cellTag+' r="'+cell+'"><'+formulaTag+'>'+escape(formula)+
        '</'+formulaTag+'><'+valueTag+'>'+value+'</'+valueTag+'></'+cellTag+'>'+x.slice(at);
     });
   }
   if(n!==1)throw new Error('Sel template Excel tidak unik: '+cell);
 }
 return xml;
}
