// Strictly allowlisted same-origin browser modules. No bundler blob workers; no secret or data files.
import {readFile,writeFile,mkdir,rm,copyFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {dirname,resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..'),out=join(root,'public','balance-workers');
const sources=[
'app/balance-monitoring/report-export.worker.mjs','app/balance-monitoring/raw-query.worker.mjs','app/balance-monitoring/raw-zip.mjs',
'app/balance-monitoring/hybrid-import.worker.mjs','app/balance-monitoring/import.worker.mjs',
'lib/balance-monitoring/raw-contract.mjs','lib/balance-monitoring/snapshot-model.mjs','lib/balance-monitoring/hybrid-browser.mjs',
'lib/balance-monitoring/stream-import.mjs','lib/balance-monitoring/import-model.mjs','lib/balance-monitoring/decimal-import.mjs','lib/balance-monitoring/xlsx-stream.mjs'];
await rm(out,{recursive:true,force:true});
for(const source of sources){let code=await readFile(join(root,source),'utf8');
 if(source.endsWith('report-export.worker.mjs')||source.endsWith('raw-query.worker.mjs')){if(!code.includes("import('xlsx')"))throw Error('XLSX worker import anchor missing');code=code.replace("import('xlsx')","import('../../vendor/xlsx/xlsx.mjs')");}
 const dest=join(out,source);await mkdir(dirname(dest),{recursive:true});await writeFile(dest,code);
}
const require=createRequire(import.meta.url),xlsxRoot=dirname(require.resolve('xlsx')),vendor=join(out,'vendor','xlsx');
await mkdir(join(vendor,'dist'),{recursive:true});
await copyFile(join(xlsxRoot,'xlsx.mjs'),join(vendor,'xlsx.mjs'));
const source=await readFile(join(xlsxRoot,'xlsx.mjs'),'utf8');
if(source.includes('./dist/cpexcel.full.mjs'))await copyFile(join(xlsxRoot,'dist','cpexcel.full.mjs'),join(vendor,'dist','cpexcel.full.mjs'));
await copyFile(join(xlsxRoot,'LICENSE'),join(vendor,'LICENSE'));
console.log('Balance workers: '+sources.length+' allowlisted same-origin modules and pinned XLSX vendor');
