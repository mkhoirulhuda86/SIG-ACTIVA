import type * as XLSX from 'xlsx';
import { Prisma } from '@prisma/client';
import type { DesktopMaster } from './desktop-workbook';
import type { NativeCell } from './native-7000-revision';

type Change={group:string;code:string;amount:Prisma.Decimal;row:number};
const d=(v:string|number)=>new Prisma.Decimal(v);
const normalized=(x:unknown)=>typeof x==='string'?x.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g,''):'';
const groupRows={
 HPP:{base:3,max:15,left:'C',right:'H',total:20,formula:'SUM(C4:C19)',label:'Total HPP',prefix:'H'},
 ADUM:{base:22,max:9,left:'D',right:'I',total:32,formula:'SUM(C23:C31)',label:'Total Umum & Administrasi',prefix:'N'},
 PASAR:{base:34,max:9,left:'E',right:'J',total:44,formula:'SUM(C35:C43)',label:'Total Pemasaran',prefix:'N'},
} as const;
const derivative:Record<number,number>={36:6,38:8,40:10,41:11,42:3};
const equivalentLabel=(a:unknown,b:unknown)=>{
 const key=(x:unknown)=>normalized(x)
   .replace(/urusanumum(?:dan)?adm(?:inistrasi)?kantor/g,'umumadmkantor')
   .replace(/deplesi/g,'').replace(/assuransi/g,'asuransi').replace(/pajakdan/g,'pajak');
 return !!key(a)&&key(a)===key(b);
};

/** Adib v2.9.1 CS SIG layout, not a generic formula evaluator.
 * Adjusted subtotals remain separate from native SAP rows. The original raw
 * vs. adjusted reconciliation visibly changes by the documented adjustment. */
export function planNative2000Revision(workbook:XLSX.WorkBook,master:DesktopMaster,
 changes:readonly Change[]):NativeCell[]{
 const nonzero=changes.filter(c=>!c.amount.isZero());
 if(!nonzero.length)return [];
 const summary=workbook.Sheets['CS SIG'],controls=workbook.Sheets.Control;
 if(master.scope.companyCode!=='2000'||!summary||!controls||
   !['Rincian Biaya','TB','cc_adm','cc_psr','cc_drv'].every(s=>workbook.Sheets[s]))
   throw new Error('Format TB 2000 Adib belum dikenali untuk revisi native.');
 const read=(sheet:string,cell:string,expected:string):Prisma.Decimal=>{
   const x=workbook.Sheets[sheet]?.[cell];
   if(x?.f===expected&&sheet==='Control'&&cell==='B12'&&x.v==null)
     return read('CS SIG','C51','C49-C50').mul(1000);
   if(x?.f!==expected||typeof x.v!=='number'||!Number.isFinite(x.v))
     throw new Error('Rumus atau nilai dasar TB 2000 tidak sesuai: '+sheet+'!'+cell);
   return d(x.v);
 };
 const out:NativeCell[]=[];
 const put=(sheet:string,cell:string,original:string,delta:Prisma.Decimal,increment?:string)=>{
   const value=read(sheet,cell,original).add(delta).toSignificantDigits(15).toString();
   out.push({sheet,cell,value,formula:increment?'('+original+')+('+increment+')':original});
 };
 const totals=new Map<string,Prisma.Decimal>(), used=new Set<number>();
 for(const c of nonzero){
   const group=groupRows[c.group as keyof typeof groupRows],match=/^([HN])(\d{2})$/.exec(c.code);
   const index=match?Number(match[2]):0;
   if(!group||!match||match[1]!==group.prefix||index<1||index>group.max||
     !Number.isSafeInteger(c.row)||c.row<1)
     throw new Error('Subgrup TB 2000 belum punya tautan native: '+c.group+'/'+c.code);
   const row=group.base+index;
   const labels=master.natures.filter(n=>n.active&&n.groupCode===c.group&&n.natureCode===c.code);
   if(used.has(row)||labels.length!==1||!equivalentLabel(summary['B'+row]?.v,labels[0].natureLabel))
     throw new Error('Label subgrup TB 2000 tidak unik atau berbeda dari Adib: '+c.group+'/'+c.code);
   used.add(row);
   const formula="SUMIF('Rincian Biaya'!$"+group.left+"$4:$"+group.left+"$383,'CS SIG'!B"+row+
      ",'Rincian Biaya'!$"+group.right+"$4:$"+group.right+"$383)/1000"+
      (derivative[row]?'-cc_drv!C'+derivative[row]:'');
   const delta=c.amount.div(1000);
   put('CS SIG','C'+row,formula,delta,"'TB Revisi SIG Activa'!D"+c.row+'/1000');
   totals.set(c.group,(totals.get(c.group)??d(0)).add(delta));
 }
 let total=d(0);
 for(const [name,delta] of totals){
   const g=groupRows[name as keyof typeof groupRows];
   if(!equivalentLabel(summary['A'+g.total]?.v,g.label))throw new Error('Subtotal Adib tidak dikenali.');
   put('CS SIG','C'+g.total,g.formula,delta);
   total=total.add(delta);
 }
 put('CS SIG','C47','C32+C44+C20',total);
 put('CS SIG','C49','C48-C47',total.neg());
 put('CS SIG','C51','C49-C50',total.neg());
 put('Control','B12',"'CS SIG'!C51*1000",total.neg().mul(1000));
 return out;
}
