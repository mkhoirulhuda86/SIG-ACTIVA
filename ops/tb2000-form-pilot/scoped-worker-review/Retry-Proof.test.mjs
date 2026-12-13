import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
const root=path.dirname(fileURLToPath(import.meta.url));
const helper=path.join(root,'Verify-Tb2000ScopedForm.mjs');
const canon=x=>Array.isArray(x)?x.map(canon):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canon(x[k])])):x;
const digest=x=>createHash('sha256').update(JSON.stringify(canon(x))).digest('hex');
const mapHash=({scope,revision,coaDirectory,mappings,natures})=>digest({scope,revision,coaDirectory,mappings,natures});
function run(t,cmd,prior,fresh,...args){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'retry-proof-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const p=path.join(dir,'old.json'), before=JSON.stringify(prior);
 fs.writeFileSync(p,before);
 const r=spawnSync(process.execPath,[helper,cmd,p,...args],{input:JSON.stringify(fresh),encoding:'utf8'});
 assert.equal(fs.readFileSync(p,'utf8'),before);
 return r;
}
const original={scope:{companyCode:'2000',fiscalYear:2026,fiscalPeriod:9},revision:123,coaDirectory:[{id:1}],mappings:[{id:1}],natures:[{id:1}],adjustments:[{adjustmentId:1}],formResume:{inputsSha256:'x'},needsForm:true};
test('canonical form ordering accepted, changed same digest rejected',t=>{
 assert.equal(run(t,'compare-form',{b:1,a:{x:2}},{a:{x:2},b:1}).status,0);
 assert.equal(run(t,'compare-form',{b:1,inputsSha256:'x'},{b:2,inputsSha256:'x'}).status,1);
});
test('pinned additive mapping and directory passes only exact hashes',t=>{
 const fresh={...original,coaDirectory:[...original.coaDirectory,{id:2}],mappings:[...original.mappings,{id:2}]};
 assert.equal(run(t,'compare-master',{desktopMaster:original},fresh,mapHash(original),mapHash(fresh)).status,0);
 assert.equal(run(t,'compare-master',{desktopMaster:original},fresh,'a'.repeat(64),mapHash(fresh)).status,1);
});
test('old row mutation, duplicate and unrelated form rejected even with matching new hash',t=>{
 const mutated={...original,mappings:[{id:1,change:true},{id:2}]};
 const dup={...original,mappings:[{id:1},{id:1}]};
 const form={...original,mappings:[{id:1},{id:2}],formResume:{inputsSha256:'different'}};
 for(const fresh of [mutated,dup,form])assert.equal(run(t,'compare-master',{desktopMaster:original},fresh,mapHash(original),mapHash(fresh)).status,1);
});
