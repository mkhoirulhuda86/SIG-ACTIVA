// Bounded ZIP/OOXML reader for standard, non-encrypted Excel .xlsx. No Number conversion for money.
const MB=1024*1024, utf8=new TextDecoder('utf-8',{fatal:true});
const u16=(v,p)=>v.getUint16(p,true),u32=(v,p)=>v.getUint32(p,true);
const view=async(blob,start,end)=>new DataView(await blob.slice(start,end).arrayBuffer());
const fail=m=>{throw Error(m)};
const safePath=p=>p&&!p.startsWith('/')&&!p.split('/').includes('..')&&!p.includes('\\');
export async function zipEntries(blob){
 if(blob.size>150*MB||blob.size<22)fail('XLSX size unsupported');
 const offset=Math.max(0,blob.size-65557),tail=await view(blob,offset,blob.size);
 let e=-1;for(let i=tail.byteLength-22;i>=0;i--)if(u32(tail,i)===0x06054b50&&i+22+u16(tail,i+20)===tail.byteLength){e=i;break;}
 if(e<0||u16(tail,e+4)||u16(tail,e+6)||u16(tail,e+8)!==u16(tail,e+10))fail('Invalid or multi-disk ZIP');
 const count=u16(tail,e+10),size=u32(tail,e+12),start=u32(tail,e+16);
 if(count>10000||size>16*MB||start+size>offset+e)fail('Unsupported ZIP directory');
 const cd=await view(blob,start,start+size),entries=new Map();let pos=0;
 for(let i=0;i<count;i++){
  if(pos+46>size||u32(cd,pos)!==0x02014b50)fail('Invalid ZIP entry');
  const flags=u16(cd,pos+8),method=u16(cd,pos+10),crc=u32(cd,pos+16),compressed=u32(cd,pos+20),plain=u32(cd,pos+24),len=u16(cd,pos+28),extra=u16(cd,pos+30),comment=u16(cd,pos+32),local=u32(cd,pos+42);
  if(pos+46+len+extra+comment>size||flags&1||![0,8].includes(method)||plain===0xffffffff||compressed===0xffffffff||local===0xffffffff||u16(cd,pos+34))fail('Unsupported ZIP entry');
  const name=utf8.decode(new Uint8Array(cd.buffer,cd.byteOffset+pos+46,len));if(!safePath(name)||entries.has(name))fail('Invalid ZIP path');
  entries.set(name,{flags,method,crc,compressed,plain,local});pos+=46+len+extra+comment;
 }
 if(pos!==size)fail('ZIP directory length mismatch');
 const crcTable=Array.from({length:256},(_,i)=>{let n=i;for(let k=0;k<8;k++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
 async function* bytes(name,limit){
  const a=entries.get(name);if(!a||a.plain>limit)fail('Missing/oversize XLSX part: '+name);
  if(a.local+30>start)fail('Invalid ZIP local offset');const h=await view(blob,a.local,a.local+30);
  if(u32(h,0)!==0x04034b50||u16(h,8)!==a.method||u16(h,6)!==a.flags)fail('ZIP header mismatch');
  const nameLen=u16(h,26),p=a.local+30+nameLen+u16(h,28);if(p+a.compressed>start)fail('Invalid ZIP data extent');
  if(await blob.slice(a.local+30,a.local+30+nameLen).text()!==name)fail('ZIP local path mismatch');
  let stream=blob.slice(p,p+a.compressed).stream();if(a.method===8)stream=stream.pipeThrough(new DecompressionStream('deflate-raw'));
  let n=0,crc=0xffffffff;const reader=stream.getReader();
  try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>a.plain||n>limit)fail('XLSX expansion limit exceeded');for(const b of value)crc=crcTable[(crc^b)&255]^(crc>>>8);yield value;}
  if(n!==a.plain||((crc^0xffffffff)>>>0)!==a.crc)fail('Corrupt XLSX part: '+name);}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 }
 async function* chunks(name,limit){const decoder=new TextDecoder('utf-8',{fatal:true});for await(const b of bytes(name,limit))yield decoder.decode(b,{stream:true});yield decoder.decode();}
 async function text(name,limit){let s='';for await(const c of chunks(name,limit))s+=c;return s;}
 return {has:n=>entries.has(n),chunks,text};
}
function decode(s){return s.replace(/&(?:amp|lt|gt|quot|apos|#x[0-9a-fA-F]+|#\d+);/g,m=>{const v=m.slice(1,-1);if(v[0]==='#')return String.fromCodePoint(v[1]==='x'?parseInt(v.slice(2),16):Number(v.slice(1)));return {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"}[v];}).replace(/_x([0-9a-fA-F]{4})_/g,(_,x)=>String.fromCharCode(parseInt(x,16)));}
function attrs(s){const a={};for(const m of s.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g))a[m[1]]=decode(m[2]??m[3]);return a;}
function texts(s){return [...s.replace(/<rPh\b[^>]*>[\s\S]*?<\/rPh>/g,'').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m=>decode(m[1])).join('');}
// Stream complete elements only; discard XML outside the selected element. Bounds prevent unclosed tags consuming memory.
async function* elements(chunks,tag){let pending='';const re=new RegExp('<'+tag+'(?=[\\s/>])');const close='</'+tag+'>';for await(const chunk of chunks){pending+=chunk;while(true){const m=re.exec(pending);if(!m){pending=pending.slice(-tag.length-4);break;}if(m.index)pending=pending.slice(m.index);const end=pending.indexOf('>');if(end<0)break;if(pending[end-1]==='/'){yield pending.slice(0,end+1);pending=pending.slice(end+1);continue;}const z=pending.indexOf(close,end+1);if(z<0)break;yield pending.slice(0,z+close.length);pending=pending.slice(z+close.length);}if(pending.length>4*MB)fail('Oversize XML element: '+tag);}if(re.test(pending))fail('Truncated XML element: '+tag);}
function assertXml(s){if(/<!DOCTYPE|<!ENTITY/i.test(s))fail('Unsupported XML declaration');}
export async function openXlsx(blob){
 const zip=await zipEntries(blob);const wb=await zip.text('xl/workbook.xml',8*MB),rels=await zip.text('xl/_rels/workbook.xml.rels',2*MB);assertXml(wb);assertXml(rels);
 const pr=/<workbookPr\b([^>]*)>/.exec(wb);if(pr&&['1','true'].includes(attrs(pr[1]).date1904))fail('Excel 1904 date system unsupported');
 const targets=new Map();let sharedPath=null;for(const m of rels.matchAll(/<Relationship\b([^>]*)\/?\s*>/g)){const a=attrs(m[1]);if(a.TargetMode==='External')continue;const p=a.Target?.startsWith('/')?a.Target.slice(1):'xl/'+a.Target;if(!safePath(p))continue;if(a.Type?.endsWith('/worksheet'))targets.set(a.Id,p);if(a.Type?.endsWith('/sharedStrings'))sharedPath=p;}
 const sheets=new Map();for(const m of wb.matchAll(/<sheet\b([^>]*)\/?\s*>/g)){const a=attrs(m[1]),target=targets.get(a['r:id']);if(!a.name||!target||sheets.has(a.name))fail('Unsupported worksheet relationship');sheets.set(a.name,target);}
 if(!sheets.size)fail('No supported worksheets');
 const strings=[];if(sharedPath){for await(const si of elements(zip.chunks(sharedPath,100*MB),'si')){strings.push(texts(si));if(strings.length>2_000_000)fail('Too many shared strings');}}
 async function* rows(name,maxCol=28){const path=sheets.get(name);if(!path)fail('Missing sheet '+name);let prev=0;
  for await(const xml of elements(zip.chunks(path,300*MB),'row')){
   const n=Number(attrs(xml.slice(0,xml.indexOf('>'))).r);if(!Number.isInteger(n)||n<=prev||n>1048576)fail('Invalid row index '+name);prev=n;const cells=[];
   for(const m of xml.matchAll(/<c(?=[\s/>])([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)){
    const a=attrs(m[1]),ref=/^([A-Z]{1,3})(\d+)$/.exec(a.r??'');if(!ref||Number(ref[2])!==n)fail('Invalid cell address');let col=0;for(const ch of ref[1])col=col*26+ch.charCodeAt(0)-64;if(col>maxCol)continue;if(cells[col-1])fail('Duplicate cell');
    const body=m[2]??'',v=/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(body)?.[1];let cell={t:a.t??'n',v:v==null?null:decode(v)};
    if(/<f(?=[\s/>])/.test(body))cell.f=true;
    if(a.t==='s'&&v!=null){if(!/^\d+$/.test(v)||Number(v)>=strings.length)fail('Invalid shared string index');cell.v=strings[Number(v)];}
    else if(a.t==='inlineStr')cell.v=texts(body);
    else if(a.t==='b'&&v!=null)cell.v=v==='1'?'TRUE':'FALSE';
    cells[col-1]=cell;
   }
   yield {n,cells};
  }
 }
 return {names:[...sheets.keys()],rows};
}
