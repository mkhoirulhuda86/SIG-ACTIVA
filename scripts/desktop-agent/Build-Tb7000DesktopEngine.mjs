/** Compile exactly the workbook engine's local dependency graph; no database or network. */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import ts from 'typescript';

const entry='scripts/desktop-agent/Build-CostStructurePackage.ts';
const base=process.cwd();
const allowed=new Set(['@prisma/client','xlsx','node:fs/promises','node:path','node:zlib','node:crypto']);
const optional=process.argv[3];
if(process.argv.length>4||(optional!==undefined&&optional!=='--scoped'))throw new Error('Unexpected build option');
const scope=optional==='--scoped'?'STAGE_TB7000_TYPED_FORM':'PRODUCTION_TB7000_202611';
const dest=process.argv[2];
if(!dest||!path.isAbsolute(dest)||fs.existsSync(dest)) throw new Error('Use a new absolute engine package directory.');
const todo=[entry], seen=new Set(todo), compiled=new Map();
while(todo.length){
 const n=todo.pop();
 const body=fs.readFileSync(path.join(base,n),'utf8');
 for(const item of ts.preProcessFile(body,true,true).importedFiles){
   if(!item.fileName.startsWith('.')){
     if(!allowed.has(item.fileName))throw new Error('Unexpected runtime dependency: '+item.fileName);
     continue;
   }
   const b=path.normalize(path.join(path.dirname(n),item.fileName));
   if(b.startsWith('..')||path.isAbsolute(b))throw new Error('Source resolution left the engine tree.');
   const f=[b,b+'.ts',b+'/index.ts'].find(z=>fs.existsSync(path.join(base,z))&&fs.statSync(path.join(base,z)).isFile());
   if(!f||!f.endsWith('.ts'))throw new Error('Unresolved engine input: '+item.fileName);
   if(!seen.has(f)){seen.add(f);todo.push(f);}
 }
 const result=ts.transpileModule(body,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true,sourceMap:false},reportDiagnostics:true,fileName:n});
 if(result.diagnostics?.some(x=>x.category===ts.DiagnosticCategory.Error))throw new Error('Engine transpilation failed for '+n);
 compiled.set(n.replace(/\.ts$/,'.js'),result.outputText);
}
compiled.set('package.json','{"private":true,"type":"commonjs"}');
compiled.set('scripts/desktop-agent/build-cost-structure-package.mjs',
  "await import('./Build-CostStructurePackage.js');\n");
const pins={};
for(const [n,body] of [...compiled.entries()].sort((a,b)=>a[0].localeCompare(b[0]))){
 const out=path.join(dest,n);
 fs.mkdirSync(path.dirname(out),{recursive:true});
 fs.writeFileSync(out,body,{flag:'wx'});
 pins[n]=crypto.createHash('sha256').update(body).digest('hex');
}
fs.writeFileSync(path.join(dest,'engine-source-manifest.json'),JSON.stringify({scope,pins}),{flag:'wx'});
console.log(Object.keys(pins).length+' compiled engine files; requires approved xlsx and @prisma/client runtime');
