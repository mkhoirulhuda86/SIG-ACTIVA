import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
const proofName='tb2000-scoped-capture.json';
const re=/^[a-f0-9]{64}$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
function need(x,code){if(!x)throw new Error(code);}
const canon=x=>Array.isArray(x)?x.map(canon):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canon(x[k])])):x;
const sha=(b)=>createHash('sha256').update(b).digest('hex');
const cs=x=>JSON.stringify(canon(x));
function json(p){return JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));}
function safe(root,rel,max){
 let p=root;
 for(const k of rel.split('/')){p=path.join(p,k);need(!fs.lstatSync(p).isSymbolicLink(),'UNTRUSTED_ARTIFACT');}
 let s=fs.statSync(p);need(s.isFile()&&s.size>0&&s.size<=max&&fs.realpathSync(p).toLowerCase()===p.toLowerCase(),'UNTRUSTED_ARTIFACT');
 return [p,s];
}
function verify(action,root,jobId,year,month,claim){
 need(/^(20[0-9]{2}|2100)$/.test(year)&&/^(?:0[2-9]|1[0-2])$/.test(month),'GRANT_SCOPE');
 const y=Number(year),m=Number(month),scope={companyCode:'2000',fiscalYear:y,fiscalPeriod:m};
 const from=year+'-'+month+'-01',to=year+'-'+month+'-'+String(new Date(Date.UTC(y,m,0)).getUTCDate()).padStart(2,'0');
 const ytd=[['FY',y,'1 -',m].join(' '),['FY',y,'1 -',m-1].join(' ')];
 const paths=['request.json','workbook.xlsx','tb2000-native/raw-tb-attempt/input/RAW_TB.xlsx',...['ADUM','PSR','DRV'].map(k=>'tb2000-native/'+k+'-'+year+month+'-native.tsv')];
 root=path.resolve(root);
 need(uuid.test(jobId)&&path.basename(root)===jobId&&fs.realpathSync(root).toLowerCase()===root.toLowerCase(),'SCOPE_ERROR');
 const [req,reqstat]=safe(root,paths[0],4096);need(cs(json(req))===cs(scope),'REQUEST_SCOPE');
 const list={};
 for(const p of paths){const [f,st]=safe(root,p,60*1024*1024);need(st.mtimeMs>=reqstat.mtimeMs,'STALE_CAPTURE');list[p]=sha(fs.readFileSync(f));}
 const receipt={protocol:1,jobId,scope,postingFrom:from,postingTo:to,ytdHeaders:ytd,artifacts:list,sourceSha256:list['workbook.xlsx']};
 if(action==='capture'){fs.writeFileSync(path.join(root,proofName),JSON.stringify(receipt),{flag:'wx',mode:0o600});return {sourceSha256:receipt.sourceSha256};}
 need(action==='resume','UNKNOWN_MODE');
 const [f,rstat]=safe(root,proofName,65536);
 need(rstat.mtimeMs>=reqstat.mtimeMs&&cs(json(f))===cs(receipt),'CAPTURE_CHANGED');
 need(claim&&path.resolve(claim)===path.join(root,'form-resume-scoped.json'),'UNTRUSTED_FORM');
 const [q]=safe(root,'form-resume-scoped.json',256*1024);
 const {inputsSha256,...body}=json(q), shaForm=sha(cs(body));
 need(Object.keys(body).sort().join(',')==='adjustments,baselineAdjustmentSha256,jobId,masterRevision,protocol,scope,sourceSha256,submittedAt','FORM_SHAPE');
 need(body.jobId===jobId&&cs(body.scope)===cs(scope)&&body.protocol===1&&body.sourceSha256===receipt.sourceSha256&&re.test(body.baselineAdjustmentSha256)&&
  Number.isSafeInteger(body.masterRevision)&&body.masterRevision>0&&Number.isSafeInteger(body.submittedAt)&&body.submittedAt>0&&
  Array.isArray(body.adjustments)&&re.test(inputsSha256)&&shaForm===inputsSha256,'FORM_BINDING');
 const ids=body.adjustments.map(x=>x.adjustmentId);
 need(ids.every(Number.isSafeInteger)&&ids.every((x,i)=>x>0&&(i===0||ids[i-1]<x)),'FORM_ADJUSTMENT_IDS');
 return {sourceSha256:receipt.sourceSha256,inputsSha256};
}
if(['compare-form','compare-master'].includes(process.argv[2])){
 try {
  const prior=json(process.argv[3]);
  const fresh=JSON.parse(fs.readFileSync(0,'utf8').replace(/^\uFEFF/,''));
  if(process.argv[2]==='compare-form'){
   need(cs(prior)===cs(fresh),'FRESH_FORM_CHANGED');
   console.log('TB2000_OFFLINE_RETRY_CANONICAL_FORM_OK');
  }else{
   const old=prior.desktopMaster;
   const mapHash=({scope,revision,coaDirectory,mappings,natures})=>sha(cs({scope,revision,coaDirectory,mappings,natures}));
   need(re.test(process.argv[4])&&re.test(process.argv[5])&&process.argv[4]!==process.argv[5]&&
     mapHash(old)===process.argv[4]&&mapHash(fresh)===process.argv[5],'RETRY_MAPPING_DIGEST');
   for(const field of ['scope','revision','natures','adjustments','formResume','needsForm']){
    need(cs(old[field])===cs(fresh[field]),'RETRY_MASTER_FIELD_CHANGED');
   }
   for(const field of ['coaDirectory','mappings']){
    const byId=new Map(fresh[field].map(v=>[v.id,cs(v)]));
    need(byId.size===fresh[field].length&&new Set(old[field].map(v=>v.id)).size===old[field].length&&
      old[field].every(v=>byId.get(v.id)===cs(v)),'RETRY_MASTER_NOT_ADDITIVE');
   }
   console.log('TB2000_OFFLINE_RETRY_MASTER_OK');
  }
 }catch(e){console.error('TB2000_OFFLINE_RETRY_PROOF_'+(/^[A-Z_]+$/.test(e?.message)?e.message:'FAILED'));process.exitCode=1;}
}else if(process.argv[2]==='selftest'){
 const sample={a:{z:3,b:1},f:[{y:2,a:3}]};
 need(cs(sample)==='{"a":{"b":1,"z":3},"f":[{"a":3,"y":2}]}','CANONICAL_SELFTEST');
 console.log('TB2000_SCOPED_FORM_VERIFIER_READY');
}else{
 try{console.log(JSON.stringify(verify(...process.argv.slice(2))));}
 catch(e){console.error('TB2000_SCOPED_LOCAL_PROOF_'+(/^[A-Z_]+$/.test(e?.message)?e.message:'FAILED'));process.exitCode=1;}
}

