import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import * as XLSX from 'xlsx';

test('local CLI verifies fiscal workbook independently and extracts source audit without uploading it', (t) => {
  const dir=mkdtempSync(join(tmpdir(),'cost-agent-test-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const workbook=XLSX.utils.book_new();
  const add=(name:string, rows:unknown[][]) => XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows),name);
  add('TB',[[null,'FY 2026 1 - 11','FY 2026 1 - 10','Variance'],
    ['FS Item/Account','1 IDR','1 IDR','1 IDR'],['Beban Uji SGG /61110001',110,0,110]]);
  add('CC ADUM',[['Account','Amount'],['61110001',10]]);
  add('CC PASAR',[['Account','Amount'],['61110002',100]]);
  add('Rincian Biaya',[['Headers','for local contract test'],['61110001',10]]);
  add('SI',[['UMUM & ADMINISTRASI'],['Bahan Penolong','0.01'],['Total ADUM','0.01'],
    ['Pemasaran'],['Perniagaan','0.10'],['Total Perniagaan','0.10']]);
  const bytes:Buffer=XLSX.write(workbook,{type:'buffer',bookType:'xlsx'});
  const upload=join(dir,'input.xlsx'), manifestPath=join(dir,'input.json'), out=join(dir,'out');
  writeFileSync(upload,bytes); mkdirSync(out);
  const identity={scope:{companyCode:'2000',fiscalYear:2026,fiscalPeriod:11},
    sourceSha256:createHash('sha256').update(bytes).digest('hex'),mappingSha256:'1'.repeat(64),adjustmentSha256:'2'.repeat(64)};
  const resolved={companyCode:'2000',input:{supportControl:{rincianAdumTotal:'10.00',rincianPasarTotal:'100.00',
    derivativeDetailTotal:'0.00',derivativeControlTotal:'0.00'},sourceLines:['ADUM','PASAR'].map((g,i)=>({
      sourceRowId:i+1,uploadId:1,uploadVersion:1,logicalSourceCode:'CC_'+g,sourceRowNumber:3,coaId:i+1,coaCode:String(61110001+i),
      amount:i?'100.00':'10.00',disposition:'MAPPED',costGroupId:i+1,groupCode:g,natureId:i+11,natureCode:'N01',
      targetActive:true,natureCalculationType:'MAPPED',applicableMappingCount:1,
    }))}};
  writeFileSync(manifestPath,JSON.stringify({identity,resolved,auditRows:[{source:'AUDIT_SI',rowNumber:9,label:'Untrusted override',value:'999'}]}));
  const run=()=>spawnSync(process.execPath,['scripts/desktop-agent/build-cost-structure-package.mjs',manifestPath,out,upload],{encoding:'utf8'});
  const success=run(); assert.equal(success.status,0,success.stderr);
  const packet=JSON.parse(readFileSync(join(out,'cost-package.json'),'utf8'));
  assert.equal(packet.companyTotal,'110.00');
  assert.match(JSON.stringify(packet.auditRows), /Bahan Penolong/);
  assert.doesNotMatch(JSON.stringify(packet.auditRows), /Untrusted override/);
  identity.scope.fiscalPeriod=10;
  writeFileSync(manifestPath,JSON.stringify({identity,resolved}));
  const rejected=run();assert.equal(rejected.status,1);assert.match(rejected.stderr,/digest or fiscal header/);
});
