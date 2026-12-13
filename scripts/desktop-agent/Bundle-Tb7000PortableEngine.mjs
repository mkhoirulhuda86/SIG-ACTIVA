/** Bundle the compiled offline engine plus its pinned XLSX and decimal runtimes. */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
const local=createRequire(import.meta.url);
const webpackModule=local('next/dist/compiled/webpack/webpack');
if(typeof webpackModule.init==="function")webpackModule.init();
const {webpack}=webpackModule;
const optional=process.argv[4];
if(process.argv.length>5||(optional!==undefined&&optional!=='--scoped'))throw new Error('Unexpected build option');
const scope=optional==='--scoped'?'STAGE_TB7000_TYPED_FORM':'PRODUCTION_TB7000_202611';
const [engine,target]=process.argv.slice(2);
if (![engine,target].every(x=>x&&path.isAbsolute(x))||fs.existsSync(target)) throw new Error('Use explicit compiled-engine and fresh portable-output directories');
const input=path.join(engine,'scripts/desktop-agent/Build-CostStructurePackage.js');
if(!fs.existsSync(input))throw new Error('Expected package produced by Build-Tb7000DesktopEngine');
const prisma=local('@prisma/client');
const prismaRequire=createRequire(local.resolve('@prisma/client'));
const runtime=prismaRequire.resolve('@prisma/client-runtime-utils');
if(prismaRequire(runtime).Decimal!==prisma.Prisma.Decimal)throw new Error('Portable decimal runtime differs from current Prisma');
fs.mkdirSync(target);
const shim=path.join(target,'prisma-decimal-only.cjs');
fs.writeFileSync(shim,"const {Decimal}=require("+JSON.stringify(runtime)+");module.exports={Prisma:{Decimal}};\n",{flag:'wx'});
const compiler=webpack({mode:'production',target:'node20',entry:input,devtool:false,optimization:{minimize:false},
  output:{path:target,filename:'build-cost-structure-executable.cjs',libraryTarget:'commonjs2'},
  resolve:{alias:{'@prisma/client$':shim,'xlsx$':local.resolve('xlsx')}},
});
await new Promise((resolve,reject)=>compiler.run((err,stats)=>{
 if(err||stats?.hasErrors())return reject(err??new Error(stats.toString({all:false,errors:true})));
 resolve();
})).finally(()=>new Promise(resolve=>compiler.close(resolve)));
const executable=path.join(target,'build-cost-structure-executable.cjs');
const {code}=await local('next/dist/compiled/terser').minify(fs.readFileSync(executable,'utf8'),{
  ecma:2022, compress:{passes:1}, mangle:true, format:{comments:false},
});
if(!code)throw new Error('Portable engine minification produced no code');
fs.writeFileSync(executable,code);
fs.unlinkSync(shim);
fs.writeFileSync(path.join(target,'build-cost-structure-package.mjs'),"await import('./build-cost-structure-executable.cjs');\n",{flag:'wx'});
fs.copyFileSync(local.resolve('xlsx/package.json').replace('package.json','LICENSE'),path.join(target,'LICENSE-SheetJS'),fs.constants.COPYFILE_EXCL);
const runtimeLicense=path.join(runtime,'../../LICENSE');
if(fs.existsSync(runtimeLicense)) fs.copyFileSync(runtimeLicense,path.join(target,'LICENSE-Prisma-Runtime'),fs.constants.COPYFILE_EXCL);
const manifest={scope,includesDatabaseClient:false,pins:{}};
for(const n of ['build-cost-structure-package.mjs','build-cost-structure-executable.cjs']){
 manifest.pins[n]=crypto.createHash('sha256').update(fs.readFileSync(path.join(target,n))).digest('hex');
}
fs.writeFileSync(path.join(target,'engine-portable-manifest.json'),JSON.stringify(manifest),{flag:'wx'});
console.log('Portable desktop engine built; no Node package installation on Windows required');
