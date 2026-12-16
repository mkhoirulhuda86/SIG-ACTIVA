import {randomUUID} from 'node:crypto';
import {lstat,open,realpath,rename,unlink} from 'node:fs/promises';
import {dirname,isAbsolute,join,resolve} from 'node:path';
const CAP=64*1024;
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
async function directory(path){
 if(!isAbsolute(path))throw Error('OTA_STATE_PATH');
 const st=await lstat(path);if(!st.isDirectory()||st.isSymbolicLink())throw Error('OTA_STATE_PATH');
 const p=await realpath(path);
 if(process.platform==='win32'?resolve(p).toLowerCase()!==resolve(path).toLowerCase():resolve(p)!==resolve(path))throw Error('OTA_STATE_PATH');
 return p;
}
export async function openDesktopAgentOtaJournal(stateRoot){
 const dir=await directory(stateRoot), file=join(dir,'supervisor-journal.json');
 return Object.freeze({
  async read(){
   let st;try{st=await lstat(file);}catch(e){if(e.code==='ENOENT')return null;throw e;}
   if(!st.isFile()||st.isSymbolicLink()||st.size<1||st.size>CAP)throw Error('OTA_JOURNAL_FILE');
   const h=await open(file,'r');try{
    const data=Buffer.alloc(CAP+1), {bytesRead:n}=await h.read(data,0,data.length,0);
    if(n!==st.size||n>CAP)throw Error('OTA_JOURNAL_SIZE');
    const obj=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data.subarray(0,n)));
    if(!plain(obj))throw Error('OTA_JOURNAL_DATA');
    return obj;
   }finally{await h.close();}
  },
  async write(record){
   if(!plain(record))throw Error('OTA_JOURNAL_DATA');
   const b=Buffer.from(JSON.stringify(record));if(b.length<1||b.length>CAP)throw Error('OTA_JOURNAL_SIZE');
   const tmp=join(dir,'.journal-'+randomUUID()+'.tmp'); if(dirname(tmp)!==dir)throw Error('OTA_STATE_PATH');
   try{
    const h=await open(tmp,'wx',0o600);try{await h.writeFile(b);await h.sync();}finally{await h.close();}
    await rename(tmp,file);
   }finally{try{await unlink(tmp);}catch(e){if(e.code!=='ENOENT')throw e;}}
  },
  async clear(){try{await unlink(file);}catch(e){if(e.code!=='ENOENT')throw e;}},
 });
}
