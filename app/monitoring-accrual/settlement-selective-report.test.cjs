const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const test = require('node:test');
const React = require('react');
const {renderToStaticMarkup} = require('react-dom/server');
const ts = require('typescript');

function tsModule(file,load=require){
  const source=readFileSync(require.resolve(file),'utf8');
  const code=ts.transpileModule(source,{
    compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS},
  }).outputText;
  const fixture={exports:{}};
  new Function('require','module','exports',code)(load,fixture,fixture.exports);
  return fixture.exports;
}
const resultLogic=tsModule('../../lib/settlement/actual-result.ts');
const ui=tsModule('./SettlementActualPanel.tsx',name=>name==='@/lib/settlement/actual-result'
  ? resultLogic : name.startsWith('@/')?{}:require(name));
const render=(Component,args)=>renderToStaticMarkup(React.createElement(Component,args));

test('selective exception details distinguish Test Run exclusions, posting failures, and unresolved',()=>{
  const text=render(ui.SettlementOrderDetails,{posted:true,summary:{candidateCount:4,successfulCount:1,
    skippedTestOrders:['000000000101'],failedPostingOrders:['000000000102'],unresolvedCount:1}});
  assert.match(text,/4 kandidat · 1 dilewati · 1 gagal posting/);
  assert.match(text,/1 order perlu verifikasi/);
  assert.match(text,/<details><summary[^>]*>Lihat order exception \(2\)/);
  assert.match(text,/Dilewati setelah Test Run/);
  assert.match(text,/Gagal saat posting/);
  assert.match(text,/000000000101/);
  assert.match(text,/000000000102/);
});

test('unknown selective count never falls back to the permit count; no posting is clearly named',()=>{
  const shown=render(ui.SettlementHistoryNote,{preparedOrderCount:7,result:{status:'ACTUAL_COMPLETED',orders:7,
    executed:true,orderSummary:{candidateCount:8,successfulCount:null,skippedTestOrders:['000000000101'],failedPostingOrders:[],unresolvedCount:null}}});
  assert.match(shown,/sebagian dilewati/);
  assert.match(shown,/Jumlah berhasil belum terbaca/);
  assert.doesNotMatch(shown,/7 order berhasil|8 order berhasil/);
  assert.match(render(ui.SettlementHistoryNote,{result:{status:'TEST_ALL_SKIPPED',orders:0}}),/Tidak ada posting/);
  assert.match(render(ui.SettlementHistoryNote,{result:{status:'HELD',orderSummary:{successfulCount:0}}}),/Tidak ada posting/);
});
