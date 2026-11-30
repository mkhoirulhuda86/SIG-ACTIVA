// Raw SAP import contract. Input cells are SheetJS cell objects; no derived Excel values are trusted.
export const RAW_SHEETS = ['AR','OR','AP','Advance','OP ThirdPar','OP RelPar','GRIR','Accrual'];
export const RAW_HEADERS = ['Company Code','Document Number','Reference','Document Type','Posting Date','Document Date','Amount in local currency','Local Currency','Amount in doc. curr.','Document currency','Tax Code','Clearing Document','Clearing date','Document Header Text','Payment Block','Text','G/L Account','Cost Center','Vendor','Customer','User Name','Parked by'];
export const RAW_FIELDS = ['companyCode','documentNumber','reference','documentType','postingDate','documentDate','amountLocal','localCurrency','amountDocument','documentCurrency','taxCode','clearingDocument','clearingDate','headerText','paymentBlock','text','glAccount','costCenter','vendor','customer','userName','parkedBy'];
const norm = v => String(v ?? '').trim();
const head = v => norm(v).toLowerCase().replace(/\s+/g,' ');
export function code(v) {
  if(typeof v==='number' && (!Number.isSafeInteger(v)||v<0)) throw Error('Invalid numeric code');
  const s=norm(v);
  return /^\d+$/.test(s)?s.replace(/^0+(?=\d)/,''):s;
}
export function date(v) {
  if(v==null||v==='')return null;
  if(typeof v==='number') {
    if(!Number.isInteger(v)||v<61||v>2958465)throw Error('Invalid Excel date');
    v=new Date(Date.UTC(1899,11,30)+v*86400000).toISOString().slice(0,10);
  }
  if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))throw Error('Expected ISO date or Excel serial');
  const d=new Date(v+'T00:00:00Z');
  if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==v)throw Error('Invalid date');
  return v;
}
export function amount(v) {
  // Preserve decimal string; never strip separators, round, or substitute invalid values with zero.
  if(v==null||v==='')throw Error('Missing amount');
  const s=norm(v);
  if(!/^[+-]?\d+(\.\d+)?$/.test(s))throw Error('Invalid decimal');
  if(s.replace(/^[-+]/,'').split('.')[0].length>22||(s.split('.')[1]??'').length>12)throw Error('Amount exceeds decimal storage precision');
  return s;
}
export function value(cell) {
  if(cell?.f!=null||cell?.t==='e')throw Error('Formula/error in raw SAP column');
  return cell?.v??null;
}
export function rawHeaderMap(cells) {
  const h=cells.map(c=>head(c?.v));
  return RAW_HEADERS.map(name=> {
    const matches=h.flatMap((v,i)=>v===head(name)?[i]:[]);
    if(matches.length!==1)throw Error('Missing or duplicate header: '+name);
    return matches[0];
  });
}
export function rawRow(cells, map, sheet, sourceRow) {
  if(!RAW_SHEETS.includes(sheet))throw Error('Unsupported raw sheet');
  const values=map.map(i=>value(cells[i]));
  if(values.every(v=>v==null||norm(v)===''))return null;
  const row=Object.fromEntries(RAW_FIELDS.map((k,i)=>[k,norm(values[i])]));
  for(const k of ['companyCode','documentNumber','glAccount','localCurrency','documentCurrency'])if(!row[k])throw Error('Missing '+k);
  for(const k of ['postingDate','documentDate','clearingDate'])row[k]=date(values[RAW_FIELDS.indexOf(k)]);
  if(!row.postingDate)throw Error('Missing posting date');
  for(const k of ['amountLocal','amountDocument'])row[k]=amount(values[RAW_FIELDS.indexOf(k)]);
  row.vendorKey=code(values[18]);row.customerKey=code(values[19]);
  row.glAccount=code(values[16]);
  return {...row,sourceSheet:sheet,sourceRow};
}
export function partyMaster(rows) {
  const found=new Map(), conflicts=new Set();
  for(const [rawCode,name,category] of rows) {
    const key=code(rawCode), n=norm(name), c=norm(category);
    if(!key||!n||!c)continue;
    if(found.has(key)&&(found.get(key).name!==n||found.get(key).category!==c))conflicts.add(key);
    else found.set(key,{code:key,name:n,category:c});
  }
  return {valid:[...found.values()].filter(r=>!conflicts.has(r.code)),conflicts:[...conflicts]};
}
export function accountMaster(rows) {
  let group='';const found=new Map(),conflicts=new Set();
  for(const [label,rawGl] of rows) {
    if(norm(label))group=norm(label);
    const gl=code(rawGl);if(!gl)continue;
    if(!group)throw Error('GL without group');
    if(found.has(gl)&&found.get(gl).group!==group)conflicts.add(gl);
    else found.set(gl,{gl,group,normalSide:gl.startsWith('11')?'D':gl.startsWith('21')?'C':null});
  }
  return {valid:[...found.values()].filter(r=>!conflicts.has(r.gl)),conflicts:[...conflicts]};
}
export function resolveMaster(row,parties,accounts) {
  const keys=[...new Set([row.customerKey,row.vendorKey].filter(Boolean))];
  const party=keys.length===1?parties.get(keys[0]):null;
  const account=accounts.get(row.glAccount);
  return {partyName:party?.name??null,partyCategory:party?.category??null,partyStatus:keys.length===0?'NO_PARTY':keys.length>1?'AMBIGUOUS':party?'MAPPED':'UNMAPPED',accountGroup:account?.group??null,normalSide:account?.normalSide??null,accountStatus:account?'MAPPED':'UNMAPPED'};
}
