// No clearing-date inference. All money is represented by exact decimal strings / BigInt.
const SHEETS=['AR','OR','AP','Advance','OP ThirdPar','OP RelPar','GRIR','Accrual'];
const keyFields=['companyCode','glAccount','documentType','documentNumber'];
const normalize=v=>String(v??'').trim();
const code=v=>{const s=normalize(v);return /^\d+$/.test(s)?s.replace(/^0+(?=\d)/,''):s;};
export function itemKey(row){
 const fields=keyFields.map(k=>k==='glAccount'?code(row[k]):normalize(row[k]));
 if(fields.some(v=>!v||v.length>80||/[\u0000-\u001f]/.test(v)))throw Error('Invalid composite key');
 return fields.map(v=>v.length+':'+v).join('');
}
export function isoDay(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))throw Error('Invalid snapshot date');
 const date=new Date(value+'T00:00:00Z');if(!Number.isFinite(+date)||date.toISOString().slice(0,10)!==value)throw Error('Invalid snapshot date');return value;
}
const scale=10n**12n;
export function amountUnits(value){const m=/^(-?)(\d{1,38})(?:\.(\d{1,12}))?$/.exec(String(value));if(!m)throw Error('Invalid decimal amount');return (m[1]? -1n:1n)*(BigInt(m[2])*scale+BigInt((m[3]??'').padEnd(12,'0')));}
export function decimal(n){const s=(n<0n?-n:n).toString().padStart(13,'0');const frac=s.slice(-12).replace(/0+$/,'');return (n<0n?'-':'')+s.slice(0,-12)+(frac?'.'+frac:'');}
// Coverage must be explicitly confirmed: empty scopes are allowed only when declared by source.
// The caller must validate source counts and signed/gross controls on the server before using complete=true.
export function coverageKey(manifest){
 if(manifest?.complete!==true||!Array.isArray(manifest.scopes)||!manifest.scopes.length)throw Error('Snapshot incomplete; movement blocked');
 const keys=manifest.scopes.map(s=>{const cc=normalize(s.companyCode);if(!SHEETS.includes(s.sheet)||!cc||!Number.isSafeInteger(s.count)||s.count<0)throw Error('Invalid source scope');return s.sheet+'\u001f'+cc;});
 if(new Set(keys).size!==keys.length)throw Error('Duplicate scope');
 return keys.sort().join('\u001e');
}
export function validateCoverage(rows,manifest){
 coverageKey(manifest);const counts=new Map(manifest.scopes.map(s=>[s.sheet+'\u001f'+normalize(s.companyCode),s.count]));
 for(const r of rows){const k=r.sourceSheet+'\u001f'+normalize(r.companyCode);if(!counts.has(k)||counts.get(k)<=0)throw Error('Row outside declared scope');counts.set(k,counts.get(k)-1);itemKey(r);}
 if([...counts.values()].some(n=>n!==0))throw Error('Source count mismatch');
}
export function compareSnapshots(baseline,current,{match=()=>true}={}){
 if(isoDay(baseline.asOf)>isoDay(current.asOf))throw Error('Comparison before baseline');
 if(coverageKey(baseline.manifest)!==coverageKey(current.manifest))throw Error('Different source coverage; movement blocked');
 validateCoverage(baseline.rows,baseline.manifest);validateCoverage(current.rows,current.manifest);
 // Build presence sets from entire validated scope BEFORE applying analytical filters.
 const prior=new Set(baseline.rows.map(itemKey)),now=new Set(current.rows.map(itemKey));
 const baseRows=[],open=[],closed=[],pending=[],newRows=[];
 for(const row of baseline.rows){if(!match(row,baseline.asOf))continue;baseRows.push(row);(now.has(itemKey(row))?open:closed).push(row);}
 for(const row of current.rows){if(!match(row,current.asOf))continue;pending.push(row);if(!prior.has(itemKey(row)))newRows.push(row);}
 const metrics=rows=>{const byCurrency=new Map();for(const row of rows){const c=normalize(row.localCurrency);if(!c)throw Error('Missing currency');let a=byCurrency.get(c);if(!a)byCurrency.set(c,a={signed:0n,gross:0n,lines:0,keys:new Set()});const n=amountUnits(row.amountLocal);a.signed+=n;a.gross+=n<0n?-n:n;a.lines++;a.keys.add(itemKey(row));}return {lines:rows.length,items:new Set(rows.map(itemKey)).size,currencies:[...byCurrency].map(([currency,a])=>({currency,signed:decimal(a.signed),gross:decimal(a.gross),lines:a.lines,items:a.keys.size}))};};
 const result={baseline:metrics(baseRows),open:metrics(open),closed:metrics(closed),pending:metrics(pending),new:metrics(newRows)};
 if(result.baseline.items!==result.open.items+result.closed.items)throw Error('Movement item reconciliation failed');
 return {metrics:result,rows:{baseline:baseRows,open,closed,pending,new:newRows}};
}
// Classify the current outstanding rows by snapshot age + reviewed normal side; clearing date is irrelevant.
export function classifySnapshotRow(row,asOf,normalSide){
 const age=(Date.parse(isoDay(asOf))-Date.parse(isoDay(row.postingDate)))/86400000;if(age<0)throw Error('Posting after snapshot');
 const n=amountUnits(row.amountLocal);const status=!['D','C'].includes(normalSide)?'UNMAPPED':(normalSide==='D'?n<0n:n>0n)?'AB':n!==0n&&age>365?'LO':'OS';
 return {status,age,agingBand:age<=90?'0–90':age<=180?'91–180':age<=365?'181–365':age<=730?'366–730':'>730',postingYear:row.postingDate.slice(0,4)};
}
// A compact typed cube stores account/customer codes, age, sign and currency, not raw JSON or cached party labels.
export function aggregateSnapshot(rows,asOf){
 const out=new Map();for(const r of rows){itemKey(r);const c=classifySnapshotRow(r,asOf,null),n=amountUnits(r.amountLocal);
  const dim=[normalize(r.companyCode),code(r.glAccount),normalize(r.documentType),code(r.customer),code(r.vendor),c.postingYear,c.agingBand,n<0n?'NEG':n>0n?'POS':'ZERO',normalize(r.localCurrency)];
  if(!dim[8])throw Error('Missing currency');const k=dim.map(v=>v.length+':'+v).join('');let a=out.get(k);if(!a)out.set(k,a={dim,lines:0,signed:0n,gross:0n});a.lines++;a.signed+=n;a.gross+=n<0n?-n:n;}
 return [...out.values()].map(a=>({companyCode:a.dim[0],glAccount:a.dim[1],documentType:a.dim[2],customerKey:a.dim[3],vendorKey:a.dim[4],postingYear:a.dim[5],agingBand:a.dim[6],polarity:a.dim[7],currency:a.dim[8],lines:a.lines,signed:decimal(a.signed),gross:decimal(a.gross)}));
}
export function monthKey(asOf){return isoDay(asOf).slice(0,7);}
export function monthOffset(month,delta){if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||!Number.isInteger(delta))throw Error('Invalid month');const d=new Date(month+'-01T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+delta);return d.toISOString().slice(0,7);}
// Only READY snapshots whose aggregate is committed and reconciled are eligible.
// This is a plan, not an object deletion. Apply under transaction/lease and recheck references before removal.
export function planRetention(snapshots,anchorMonth,{months=12,leasedIds=[]}={}){
 if(!Number.isInteger(months)||months<1||months>12)throw Error('Retention must be 1–12 months');
 const cutoff=monthOffset(anchorMonth,1-months);const ids=new Set(),latest=new Map(),lease=new Set(leasedIds);
 for(const s of snapshots){if(!s.id||ids.has(s.id))throw Error('Duplicate snapshot ID');ids.add(s.id);const month=monthKey(s.asOf);if(month>anchorMonth)throw Error('Future snapshot');if(s.state!=='READY'||s.reconciled!==true||s.aggregateReady!==true)continue;
  if(!Number.isSafeInteger(s.revision)||s.revision<1)throw Error('Invalid snapshot revision');const old=latest.get(month);if(!old||s.asOf>old.asOf||s.asOf===old.asOf&&s.revision>old.revision)latest.set(month,s);else if(s.asOf===old.asOf&&s.revision===old.revision)throw Error('Duplicate monthly ordering');}
 const keep=new Set([...latest].filter(([m])=>m>=cutoff).map(([,s])=>s.id));
 // Do not delete failed/in-progress snapshots here: their cleanup is a separate lifecycle.
 const remove=snapshots.filter(s=>s.state==='READY'&&s.reconciled===true&&s.aggregateReady===true&&s.rawAvailable===true&&!keep.has(s.id)&&!lease.has(s.id)&& (monthKey(s.asOf)<cutoff||latest.get(monthKey(s.asOf))?.rawAvailable===true)).map(s=>s.id);
 return {cutoff,monthly:[...latest].sort((a,b)=>a[0].localeCompare(b[0])).map(([month,s])=>({month,id:s.id,rawAvailable:s.rawAvailable===true&&keep.has(s.id)})),keep:[...keep],remove};
}
export function trendSnapshots(snapshots,{mode='monthly',from,to}){
 isoDay(from);isoDay(to);if(from>to)throw Error('Invalid trend range');if(!['monthly','running'].includes(mode))throw Error('Invalid trend mode');
 const valid=snapshots.filter(s=>s.state==='READY'&&s.reconciled===true&&s.aggregateReady===true&&s.asOf<=to&&(mode==='running'?monthKey(s.asOf)===monthKey(to):s.asOf>=from)).sort((a,b)=>a.asOf.localeCompare(b.asOf)||a.revision-b.revision);
 if(mode==='running')return valid;const latest=new Map();for(const s of valid)latest.set(monthKey(s.asOf),s);return [...latest.values()];
}
