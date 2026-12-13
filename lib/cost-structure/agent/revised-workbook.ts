import * as XLSX from 'xlsx';
import { Prisma } from '@prisma/client';
import { planNative7000Revision, patchNativeSheet } from './native-7000-revision';
import { planNative2000Revision } from './native-2000-revision';
import type { DesktopMaster } from './desktop-workbook';
import type { computeDesktopCostPackage } from './compact-engine';

type Packet = ReturnType<typeof computeDesktopCostPackage>['body'];
type Cell = string|{money:string;formula?:string};
type Zip = {FullPaths:string[];FileIndex:Array<{type:number;content:Uint8Array}>};
const zipIO=(XLSX as unknown as {CFB:{read(x:Buffer,o:object):Zip;write(z:Zip,o:object):Buffer;utils:{cfb_add(z:Zip,p:string,data:Buffer):void;cfb_del(z:Zip,p:string):boolean}}}).CFB;
const NS='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const REVISION_SHEET='TB Revisi SIG Activa';
const xml=(value:string)=>value.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,' ').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[x]!));
const decimal=(x:string)=>new Prisma.Decimal(x);
function money(x:string|Prisma.Decimal,formula?:string):Cell{
  const z=decimal(x.toString()), fixed=z.toFixed(2);
  if(!z.isFinite()||!z.equals(fixed)||z.abs().gt('9999999999999.99'))throw new Error('Nominal Excel melebihi presisi yang aman.');
  return {money:fixed,...(formula?{formula}:{})};
}
function worksheet(rows:Cell[][]){
  const inner=rows.map((row,index)=>{
    const r=index+1;
    return `<row r="${r}">${row.map((cell,i)=>{
      const ref=XLSX.utils.encode_col(i)+r;
      if(typeof cell==='string')return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(cell)}</t></is></c>`;
      return `<c r="${ref}">${cell.formula?`<f>${xml(cell.formula)}</f>`:''}<v>${cell.money}</v></c>`;
    }).join('')}</row>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="${NS}"><dimension ref="A1:H${rows.length}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="5" topLeftCell="A6" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="2" width="20" customWidth="1"/><col min="3" max="5" width="24" customWidth="1"/><col min="6" max="6" width="22" customWidth="1"/><col min="7" max="8" width="54" customWidth="1"/></cols><sheetData>${inner}</sheetData></worksheet>`;
}
export function buildRevisionSheet(master:DesktopMaster,base:Packet,adjusted:Packet,embeddedOnly=false){
  if((!master.adjustments.length&&!embeddedOnly)||base.sourceSha256!==adjusted.sourceSha256||base.mappingSha256!==adjusted.mappingSha256||
    base.engine!==adjusted.engine||(!embeddedOnly&&base.adjustmentSha256===adjusted.adjustmentSha256)||
    [base.scope,adjusted.scope].some(s=>s.companyCode!==master.scope.companyCode||s.fiscalYear!==master.scope.fiscalYear||s.fiscalPeriod!==master.scope.fiscalPeriod))
    throw new Error('Acuan revisi TB tidak konsisten.');
  const k=(x:{costGroupId:number;natureId:number})=>`${x.costGroupId}:${x.natureId}`;
  const previous=new Map(base.natureTotals.map(n=>[k(n),n]));
  const current=new Map(adjusted.natureTotals.map(n=>[k(n),n]));
  if(previous.size!==base.natureTotals.length||current.size!==adjusted.natureTotals.length||!current.size)throw new Error('Identitas subgrup TB ganda atau kosong.');
  const subgroups=[...new Set([...current.keys(),...previous.keys()])].map(key=>{
    const old=previous.get(key), after=current.get(key), row=after??old!;
    const before=old?.amount??'0.00',final=after?.amount??'0.00';
    return {row,before,final,delta:decimal(final).sub(before)};
  }).sort((a,b)=>a.row.groupCode.localeCompare(b.row.groupCode)||a.row.natureCode.localeCompare(b.row.natureCode));
  const beforeTotal=subgroups.reduce((acc,v)=>acc.add(v.before),decimal('0'));
  const afterTotal=subgroups.reduce((acc,v)=>acc.add(v.final),decimal('0'));
  if(!beforeTotal.equals(base.companyTotal)||!afterTotal.equals(adjusted.companyTotal))throw new Error('Total revisi tidak cocok dengan hasil engine.');
  const labels=new Map(master.natures.map(n=>[k(n),n.natureLabel]));
  const rows:Cell[][]=[
    ['TB revisi SIG Activa'],
    ['Company',master.scope.companyCode,'Periode',`${master.scope.fiscalYear}-${String(master.scope.fiscalPeriod).padStart(2,'0')}`,'Mata uang','IDR'],
    [embeddedOnly?'Penyesuaian sudah tercakup di workbook sumber; tidak diterapkan ulang.':'Tab ini memuat catatan penyesuaian. Data sumber SAP tidak ditimpa.'],
    [],
    ['Kategori','Kode subgrup','Sebelum penyesuaian','Dampak penyesuaian','Sesudah penyesuaian','Nama subgrup'],
  ];
  const first=6,last=first+subgroups.length-1;
  const adjustmentFirst=last+7+adjusted.groupTotals.length;
  const slots=master.adjustments.map((a,i)=>({a,cell:'E'+(adjustmentFirst+i)}));
  if(new Set(slots.map(x=>x.a.adjustmentId)).size!==slots.length)throw new Error('Identitas penyesuaian ganda.');
  if(slots.length>500)throw new Error('Penyesuaian melebihi kapasitas lembar revisi.');
  const residual=adjusted.detail?.filter(x=>x.rule==='HPP_INVENTORY_DIFF_7000')??[];
  if(residual.length>1)throw new Error('Subgrup selisih persediaan ambigu.');
  const sum=(xs:typeof slots)=>xs.length?`SUM(${xs.map(x=>x.cell).join(',')})`:'0';
  let linked=0;
  for(const s of subgroups){
    const r=rows.length+1;
    const direct=slots.filter(x=>k(x.a)===k(s.row));
    const backout=residual[0]&&k(residual[0])===k(s.row)
      ?slots.filter(x=>x.a.groupCode==='HPP'&&x.a.impactKind==='NATURE'):[];
    const explained=direct.reduce((total,x)=>total.add(x.a.amount),decimal('0'))
      .sub(backout.reduce((total,x)=>total.add(x.a.amount),decimal('0')));
    if(!explained.equals(s.delta))throw new Error('Dampak subgrup tidak cocok dengan penyesuaian yang terdaftar.');
    const effect=direct.length||backout.length?`ROUND(${sum(direct)}-${sum(backout)},2)`:undefined;
    if(effect)linked++;
    rows.push([s.row.groupCode,s.row.natureCode,money(s.before),money(s.delta,effect),money(s.final,`ROUND(C${r}+D${r},2)`),labels.get(k(s.row))??s.row.natureCode]);
  }
  rows.push([],['Total per kategori','', 'Sebelum penyesuaian','Dampak penyesuaian','Sesudah penyesuaian']);
  for(const {group,amount} of adjusted.groupTotals){
    const r=rows.length+1,v=base.groupTotals.find(x=>x.group===group)?.amount??'0.00';
    rows.push([group,'',money(v,`SUMIF(A${first}:A${last},A${r},C${first}:C${last})`),
      money(decimal(amount).sub(v),`SUMIF(A${first}:A${last},A${r},D${first}:D${last})`),
      money(amount,`SUMIF(A${first}:A${last},A${r},E${first}:E${last})`)]);
  }
  rows.push(['Total biaya','',money(base.companyTotal,`SUM(C${first}:C${last})`),
    money(afterTotal.sub(beforeTotal),`SUM(D${first}:D${last})`),money(adjusted.companyTotal,`SUM(E${first}:E${last})`)]);
  rows.push([],['Penyesuaian yang disimpan di SIG Activa'],
    ['ID','Kategori','Kode subgrup','Akun GL','Nominal','Jenis dampak','Alasan','Referensi']);
  const coa=new Map(master.coaDirectory.map(x=>[x.id,x.code]));
  if(rows.length+1!==adjustmentFirst)throw new Error('Tautan tabel penyesuaian tidak sah.');
  for(const a of master.adjustments)rows.push([String(a.adjustmentId),a.groupCode,a.natureCode,
    a.coaId===null?'':coa.get(a.coaId)??'',money(a.amount),a.impactKind==='HPP_BASIS_AND_NATURE'?'Basis HPP dan subgrup':'Subgrup',a.reason,a.reference??'']);
  const hppIndex=adjusted.groupTotals.findIndex(x=>x.group==='HPP');
  return {changes:subgroups.map(({row,delta},index)=>({group:row.groupCode,code:row.natureCode,amount:delta,row:first+index})),
    hppGroupRow:hppIndex>=0?last+3+hppIndex:undefined,
    content:worksheet(rows),formulaCount:subgroups.length+linked+adjusted.groupTotals.length*3+3};
}

function nativeSheetPart(workbook:string,rels:string,sheet:string){
  const decode=(x:string)=>x.replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&amp;/g,'&');
  const attr=(value:string,key:string)=>new RegExp('(?:^|\\s)'+key+'="([^"]+)"').exec(value)?.[1];
  const sheets=[...workbook.matchAll(/<(?:[\w-]+:)?sheet\s[^>]+>/g)]
    .filter(x=>decode(attr(x[0],'name')??'')===sheet);
  const rid=sheets.length===1?attr(sheets[0][0],'r:id'):null;
  const matches=[...rels.matchAll(/<Relationship\s[^>]+>/g)].filter(x=>attr(x[0],'Id')===rid);
  const target=matches.length===1?attr(matches[0][0],'Target'):null;
  const part=target?.startsWith('/')?target.slice(1):'xl/'+(target??'');
  if(!/^xl\/worksheets\/sheet[1-9]\d*\.xml$/.test(part))throw new Error('Lembar sumber revisi Excel tidak ditemukan: '+sheet);
  return part;
}

function only(tag:string,re:RegExp,append:(hit:string)=>string){
  let found=0;const result=tag.replace(re,x=>{found++;return append(x);});
  if(found!==1)throw new Error('Struktur workbook Excel tidak dikenal.');
  return result;
}
export function buildRevisedWorkbook(original:Buffer,master:DesktopMaster,base:Packet,adjusted:Packet,embeddedOnly=false) {
  const parsed=XLSX.read(original,{type:'buffer',bookSheets:true,bookVBA:true,bookProps:true});
  if(parsed.vbaraw||!parsed.SheetNames.length||parsed.SheetNames.includes(REVISION_SHEET))throw new Error('Workbook asli tidak cocok untuk revisi.');
  const zip=zipIO.read(original,{type:'buffer'}), get=(p:string)=>{
    const i=zip.FullPaths.findIndex(x=>x.slice(x.indexOf('/')+1)===p);
    if(i<0||!zip.FileIndex[i]?.content)throw new Error('Bagian Excel yang dibutuhkan tidak ditemukan.');
    return Buffer.from(zip.FileIndex[i].content).toString('utf8');
  };
  const xmlPath='xl/workbook.xml',relsPath='xl/_rels/workbook.xml.rels',ctPath='[Content_Types].xml';
  const getTarget='xl/worksheets/tb-sig-activa-revision.xml', relationId='rIdSIGActivaTBRevision';
  if(zip.FullPaths.some(x=>x.endsWith('/'+getTarget)))throw new Error('Arsip awal sudah memuat lembar revisi.');
  const workbook=get(xmlPath),rels=get(relsPath),types=get(ctPath);
  if(!types.includes('spreadsheetml.sheet.main+xml')||rels.includes(relationId)||!workbook.includes(NS))
    throw new Error('Format workbook asli tidak didukung.');
  const ids=[...workbook.matchAll(/\bsheetId="(\d+)"/g)].map(x=>Number(x[1]));
  if(ids.length!==parsed.SheetNames.length||new Set(ids).size!==ids.length)throw new Error('Identitas lembar asli ambigu.');
  const sheetId=Math.max(...ids)+1;
  const root=workbook.match(/<([A-Za-z][A-Za-z0-9_-]*:)?workbook\b/);
  if(!root)throw new Error('Identitas workbook tidak valid.');
  const ns=root[1]??'';
  let updated=only(workbook,new RegExp(`</${ns}sheets>`,'g'),x=>`<${ns}sheet name="${REVISION_SHEET}" sheetId="${sheetId}" xmlns:r="${REL}" r:id="${relationId}"/>`+x);
  const viewPattern=new RegExp(`<${ns}workbookView\\b[^>]*>`,'g');
  if(updated.match(viewPattern)){
    updated=updated.replace(viewPattern,x=>x.replace(/\sactiveTab="[^"]*"/g,'').replace(/\/?>(?=$)/,end=>` activeTab="${parsed.SheetNames.length}"`+end));
  }else{
    updated=only(updated,new RegExp(`<${ns}sheets(?:\\s[^>]*)?>`,'g'),
      x=>`<${ns}bookViews><${ns}workbookView activeTab="${parsed.SheetNames.length}"/></${ns}bookViews>`+x);
  }
  const originalSheetHashes=zip.FullPaths.flatMap((p,i)=>zip.FileIndex[i]?.type===2&&p.includes('/xl/worksheets/')?
    [[p,Buffer.from(zip.FileIndex[i].content)] as const]:[]);
  const plan=buildRevisionSheet(master,base,adjusted,embeddedOnly);
  const native=master.scope.companyCode==='7000'&&parsed.SheetNames.includes('GHoPO')
    ?planNative7000Revision(XLSX.read(original,{type:'buffer',cellFormula:true}),master,plan.changes,plan.hppGroupRow)
    :master.scope.companyCode==='2000'&&parsed.SheetNames.includes('CS SIG')
      ?planNative2000Revision(XLSX.read(original,{type:'buffer',cellFormula:true,sheetStubs:true}),master,plan.changes):[];
  const changed=new Map<string,string>();
  for(const sheet of new Set(native.map(x=>x.sheet))){
    const path=nativeSheetPart(workbook,rels,sheet);
    changed.set(path,patchNativeSheet(get(path),native.filter(x=>x.sheet===sheet),xml));
  }
  if(native.length){
    const calc=new RegExp('<'+ns+'calcPr\\b[^>]*\\/>','g');
    if(calc.test(updated))updated=only(updated,calc,x=>x.replace(/\s(?:fullCalcOnLoad|forceFullCalc|calcMode)="[^"]*"/g,'').replace('/>',' calcMode="auto" fullCalcOnLoad="1" forceFullCalc="1"/>'));
  }
  for(const [p,data] of [[xmlPath,updated],
    [relsPath,only(rels,/<\/Relationships>/g,x=>`<Relationship Id="${relationId}" Type="${REL}/worksheet" Target="worksheets/tb-sig-activa-revision.xml"/>`+x)],
    [ctPath,only(types,/<\/Types>/g,x=>`<Override PartName="/${getTarget}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`+x)],
    [getTarget,plan.content],...changed]){
    if(p!==getTarget&&!zipIO.utils.cfb_del(zip,zip.FullPaths[0]+p))throw new Error('Bagian workbook tidak dapat diganti.');
    zipIO.utils.cfb_add(zip,p,Buffer.from(data));
  }
  const result=zipIO.write(zip,{type:'buffer',fileType:'zip',compression:true});
  const check=zipIO.read(result,{type:'buffer'});
  for(const [p,value] of originalSheetHashes){
    if([...changed.keys()].some(part=>p.endsWith('/'+part)))continue;
    const i=check.FullPaths.indexOf(p);
    if(i<0||!Buffer.from(check.FileIndex[i].content).equals(value))throw new Error('Lembar sumber Excel berubah.');
  }
  const read=XLSX.read(result,{type:'buffer',cellFormula:true});
  if(JSON.stringify(read.SheetNames)!==JSON.stringify([...parsed.SheetNames,REVISION_SHEET])||
    Object.values(read.Sheets[REVISION_SHEET]).filter(x=>x&&typeof x==='object'&&'f' in x).length!==plan.formulaCount)
    throw new Error(`Lembar revisi atau rumus Excel tidak dapat diverifikasi: ${read.SheetNames.length} lembar, ${Object.keys(read.Sheets[REVISION_SHEET]??{}).length} sel, ${plan.formulaCount} rumus.`);
  for(const edit of native){
    const saved=read.Sheets[edit.sheet]?.[edit.cell];
    if(saved?.f!==edit.formula||typeof saved?.v!=='number'||!decimal(saved.v.toString()).eq(edit.value))
      throw new Error('Revisi sel Excel tidak dapat diverifikasi: '+edit.sheet+'!'+edit.cell);
  }
  return result;
}
