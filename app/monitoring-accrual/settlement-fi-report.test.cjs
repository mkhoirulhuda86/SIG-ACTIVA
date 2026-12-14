const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const test = require('node:test');
const React = require('react');
const {renderToStaticMarkup} = require('react-dom/server');
const ts = require('typescript');

const source = readFileSync(require.resolve('./SettlementActualPanel.tsx'), 'utf8');
const code = ts.transpileModule(source, {
  compilerOptions: {jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS},
}).outputText;
const fixture = {exports:{}};
const load = name=>name.startsWith('@/')?{}:require(name);
new Function('require','module','exports',code)(load,fixture,fixture.exports);
const render = result=>renderToStaticMarkup(React.createElement(fixture.exports.SettlementHistoryNote,{result}));

test('catatan histori menampilkan jumlah posting, bukan calon dari KOC4',()=>{
  assert.match(render({status:'ACTUAL_COMPLETED',orders:7,processedOrders:3}),/3 order berhasil diproses/);
  assert.match(render({status:'ACTUAL_EXCEPTION',orders:7,processedOrders:3}),/Ada exception · 3 order berhasil/);
  assert.match(render({status:'ACTUAL_COMPLETED',orders:7,processedOrders:0}),/0 order berhasil/);
});

test('catatan tidak menebak hasil job lama dan tidak membocorkan rincian lama',()=>{
  const result = {status:'ACTUAL_COMPLETED',orders:7,fiEvidence:{rows:[{order:'000000000123',documents:[{number:'0001000017'}]}]}};
  assert.match(render(result),/Jumlah berhasil tidak tercatat/);
  assert.doesNotMatch(render(result),/0001000017|000000000123|7 order|<button|<dialog|<table/);
  assert.doesNotMatch(source,/FiDocumentDetails|verifyFi|Lengkapi dokumen FI/);
  assert.match(render({status:'NO_ORDERS',orders:0}),/Tidak ada order/);
});

test('status antrean hanya memblokir company dan periode yang sama',()=>{
 const f=fixture.exports.settlementScopeQueueStatus;
 const active={id:'one',deviceId:'d-a',company:'2000',year:2026,period:12,status:'RUNNING'};
 assert.equal(f([active],{company:'2000',year:2026,period:12}),'RUNNING');
 assert.equal(f([active],{company:'7000',year:2026,period:12}),undefined);
 assert.equal(f([active],{company:'2000',year:2026,period:11}),undefined);
 assert.equal(f([active,{...active,id:'two',company:'7000',status:'QUEUED'}],{company:'7000',year:2026,period:12}),'QUEUED');
 assert.equal(f([{...active,status:'UNVERIFIED'}],{company:'2000',year:2026,period:12}),'UNVERIFIED');
});
