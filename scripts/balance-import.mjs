import {createWriteStream} from 'node:fs';
import {mkdir,rename,rm,stat} from 'node:fs/promises';
import {once} from 'node:events';
import {finished} from 'node:stream/promises';
import {resolve} from 'node:path';
import ExcelJS from 'exceljs';
import {RAW_SHEETS,rawHeaderMap,rawRow,partyMaster,accountMaster} from '../lib/balance-monitoring/import-model.mjs';

const [mode,input,output] = process.argv.slice(2);
if (!['raw','masters'].includes(mode)||!input||!output) {
  throw Error('Usage: node scripts/balance-import.mjs raw|masters workbook.xlsx new-output-directory');
}
const out=resolve(output),tmp=out+'.staging';
if(await stat(out).then(()=>true,e=>{if(e.code==='ENOENT')return false;throw e;}))throw Error('Output directory exists');
await mkdir(tmp,{mode:0o700});
const stream=createWriteStream(resolve(tmp,'rows.ndjson'),{flags:'wx',mode:0o600});
const done=finished(stream);done.catch(()=>{});
const write=async data=>{if(!stream.write(JSON.stringify(data)+'\n'))await once(stream,'drain');};
const counts={},seen=new Set(),masterRows={};
function cells(row){
  return Array.from({length:row.cellCount},(_,i)=>{
    const v=row.getCell(i+1).value;
    if(v instanceof Date)return {v:v.toISOString().slice(0,10)};
    if(v&&typeof v==='object'){
      if('formula' in v||'sharedFormula' in v)return {f:true};
      if('error' in v)return {t:'e'};
      if('richText' in v)return {v:v.richText.map(x=>x.text).join('')};
      return {t:'e'};
    }
    return {v};
  });
}
try{
  const reader=new ExcelJS.stream.xlsx.WorkbookReader(input,{sharedStrings:'cache',styles:'cache',hyperlinks:'ignore',worksheets:'emit'});
  for await(const sheet of reader){
    const name=sheet.name;
    if(mode==='raw'&&!RAW_SHEETS.includes(name)||mode==='masters'&&!['Kode Customer','Grouping Akun'].includes(name))continue;
    seen.add(name);counts[name]=0;let map=null;
    for await(const row of sheet){
      if(mode==='raw'){
        if(row.number<2)continue;
        if(row.number===2){map=rawHeaderMap(cells(row));continue;}
        if(!map)throw Error(name+': header not found');
        try{
          const data=rawRow(cells(row),map,name,row.number);
          if(data){await write(data);counts[name]++;}
        }catch(e){throw Error(name+' row '+row.number+': '+e.message);}
      }else{
        if(row.number===1){
          const expected=name==='Kode Customer'?['Kode','Customer/vendor Name','Category']:['Remark','GL Account'];
          if(expected.some((h,i)=>String(row.getCell(i+1).value??'').trim()!==h))throw Error(name+': invalid header');
          masterRows[name]=[];continue;
        }
        if(!masterRows[name])throw Error(name+': missing header');
        const vals=cells(row).slice(0,name==='Kode Customer'?3:2);
        if(vals.some(c=>c.f||c.t==='e'))throw Error(name+' row '+row.number+': formula/error in master');
        masterRows[name].push(vals.map(c=>c.v));counts[name]++;
      }
    }
    if(mode==='raw'&&!map)throw Error(name+': missing raw header');
  }
  if(!seen.size)throw Error('No accepted sheets');
  if(mode==='masters'){
    for(const [name,rows] of Object.entries(masterRows)){
      const parsed=name==='Kode Customer'?partyMaster(rows):accountMaster(rows);
      for(const item of parsed.valid)await write({master:name,...item});
      for(const key of parsed.conflicts)await write({master:name,conflict:key});
    }
  }
  await write({type:'manifest',mode,counts,seen:[...seen],missingSheets:mode==='raw'?RAW_SHEETS.filter(s=>!seen.has(s)):['Kode Customer','Grouping Akun'].filter(s=>!seen.has(s))});
  stream.end();await done;await rename(tmp,out);
  console.log(JSON.stringify({mode,counts,output:out}));
}catch(e){
  stream.destroy();await done.catch(()=>{});await rm(tmp,{recursive:true,force:true});throw e;
}
