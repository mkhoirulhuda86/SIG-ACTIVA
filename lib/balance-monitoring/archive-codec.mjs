// Server-only archive codec. CSV/gzip with lossless text fields, bounded decoding, and content hash.
import {createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import {itemKey,amountUnits,decimal,isoDay} from './snapshot-model.mjs';
export const ARCHIVE_FIELDS=['sourceSheet','sourceRow','companyCode','documentNumber','reference','documentType','postingDate','documentDate','amountLocal','localCurrency','amountDocument','documentCurrency','taxCode','clearingDocument','clearingDate','headerText','paymentBlock','text','glAccount','costCenter','vendor','customer','userName','parkedBy'];
const MAX_PLAIN=8*1024*1024,MAX_COMPRESSED=3*1024*1024,MAX_ROWS=50000;
const allowedSheets=new Set(['AR','OR','AP','Advance','OP ThirdPar','OP RelPar','GRIR','Accrual']);
const header=ARCHIVE_FIELDS.join(',')+'\n';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const field=v=>String(v??'');
const csv=v=>{const s=field(v);if(s.length>32767||s.includes('\u0000'))throw Error('Invalid archive field');return /[",\r\n]/.test(s)?'"'+s.replaceAll('"','""')+'"':s;};
// Strict RFC 4180 parser with support for newlines and quoted fields. No numeric coercion.
export function* parseCsv(text){let row=[],cell='',state=0; // 0 unquoted, 1 quoted, 2 closing quote
 const endCell=()=>{row.push(cell);cell='';state=0;if(row.length>ARCHIVE_FIELDS.length)throw Error('Too many CSV columns');};
 for(let i=0;i<text.length;i++){const c=text[i];if(state===1){if(c==='"')state=2;else cell+=c;continue;}if(state===2&&c==='"'){cell+='"';state=1;continue;}if(c===','){endCell();continue;}if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;endCell();yield row;row=[];continue;}if(state===2)throw Error('Invalid CSV quote');if(c==='"'){if(cell)throw Error('Invalid CSV quote');state=1;}else cell+=c;}
 if(state===1)throw Error('Truncated CSV quote');if(cell||row.length||state===2){endCell();yield row;}
}
function validated(row){for(const k of ARCHIVE_FIELDS)if(k!=='sourceRow'&&field(row[k]).length>32767||field(row[k]).includes('\u0000'))throw Error('Invalid archive field');itemKey(row);if(!allowedSheets.has(row.sourceSheet)||!Number.isInteger(+row.sourceRow)||+row.sourceRow<3||+row.sourceRow>1048576)throw Error('Invalid archive row identity');isoDay(row.postingDate);for(const k of ['documentDate','clearingDate'])if(row[k])isoDay(row[k]);amountUnits(row.amountLocal);if(!/^-?\d{1,30}(?:\.\d{1,30})?$/.test(field(row.amountDocument)))throw Error('Invalid document currency amount');if(!field(row.localCurrency)||!field(row.documentCurrency))throw Error('Missing currency');return row;}
function controls(rows){const map=new Map();for(const r of rows){let a=map.get(r.localCurrency);if(!a)map.set(r.localCurrency,a={count:0,signed:0n,gross:0n});const n=amountUnits(r.amountLocal);a.count++;a.signed+=n;a.gross+=n<0n?-n:n;}return [...map].sort(([a],[b])=>a.localeCompare(b)).map(([currency,a])=>({currency,count:a.count,signed:decimal(a.signed),gross:decimal(a.gross)}));}
export function encodePartition(rows,{snapshotId,partNo}){
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(snapshotId)||!Number.isSafeInteger(partNo)||partNo<0||partNo>100000||!rows.length||rows.length>MAX_ROWS)throw Error('Invalid partition identity');
 let size=Buffer.byteLength(header);const seen=new Set(),lines=[header],sheet=rows[0].sourceSheet,companyCode=field(rows[0].companyCode);
 for(const r of rows){validated(r);if(r.sourceSheet!==sheet||field(r.companyCode)!==companyCode)throw Error('Mixed partition scope');if(seen.has(+r.sourceRow))throw Error('Duplicate source row');seen.add(+r.sourceRow);const line=ARCHIVE_FIELDS.map(k=>csv(r[k])).join(',')+'\n';size+=Buffer.byteLength(line);if(size>MAX_PLAIN)throw Error('Partition exceeds plain size cap');lines.push(line);}
 const bytes=gzipSync(Buffer.from(lines.join(''),'utf8'),{level:3});if(bytes.length>MAX_COMPRESSED)throw Error('Partition exceeds compressed size cap');
 return {bytes,descriptor:{snapshotId,partNo,objectKey:'balance/'+snapshotId+'/'+String(partNo).padStart(6,'0')+'.csv.gz',sheet,companyCode,rowCount:rows.length,plainBytes:size,compressedBytes:bytes.length,sha256:sha(bytes),totals:controls(rows)}};
}
export function decodePartition(bytes,descriptor){
 if(!(bytes instanceof Uint8Array)||bytes.length!==descriptor.compressedBytes||bytes.length>MAX_COMPRESSED||sha(bytes)!==descriptor.sha256)throw Error('Archive hash/size mismatch');
 const plain=gunzipSync(bytes,{maxOutputLength:MAX_PLAIN});if(plain.length!==descriptor.plainBytes)throw Error('Archive expansion size mismatch');const lines=parseCsv(new TextDecoder('utf-8',{fatal:true}).decode(plain));const first=lines.next().value;if(!first||first.join(',')!==header.trim())throw Error('Archive schema mismatch');
 const rows=[],seen=new Set();for(const values of lines){if(values.length!==ARCHIVE_FIELDS.length)throw Error('Invalid archive row width');const r=Object.fromEntries(ARCHIVE_FIELDS.map((k,i)=>[k,values[i]]));r.sourceRow=+r.sourceRow;for(const k of ['documentDate','clearingDate'])if(!r[k])r[k]=null;validated(r);if(r.sourceSheet!==descriptor.sheet||r.companyCode!==descriptor.companyCode||seen.has(r.sourceRow))throw Error('Archive scope/identity mismatch');seen.add(r.sourceRow);rows.push(r);if(rows.length>MAX_ROWS)throw Error('Archive row limit');}
 const expected=Array.isArray(descriptor.totals)?descriptor.totals.map(x=>({currency:x.currency,count:x.count,signed:decimal(amountUnits(x.signed)),gross:decimal(amountUnits(x.gross))})).sort((a,b)=>a.currency.localeCompare(b.currency)):[];
 if(rows.length!==descriptor.rowCount||JSON.stringify(controls(rows))!==JSON.stringify(expected))throw Error('Archive reconciliation mismatch');return rows;
}
