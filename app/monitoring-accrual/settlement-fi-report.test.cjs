const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const test = require('node:test');
const React = require('react');
const {renderToStaticMarkup} = require('react-dom/server');
const ts = require('typescript');

const code = ts.transpileModule(readFileSync(require.resolve('./SettlementActualPanel.tsx'), 'utf8'), {
  compilerOptions: {jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS},
}).outputText;
const fixture = {exports:{}};
const load = name=>name.startsWith('@/')?{}:require(name);
new Function('require','module','exports',code)(load,fixture,fixture.exports);
const render = result=>renderToStaticMarkup(React.createElement(fixture.exports.FiDocumentDetails,{result}));

test('FI report distinguishes historical, CO-only, linked, and unverified orders',()=>{
  assert.match(render({orders:7}),/Rincian dokumen FI belum tersedia/);
  const result = {orders:7,fiEvidence:{rows:[
    {order:'000000000123',status:'FI_LINKED',documents:[{number:'0001000017'}]},
    {order:'000000000456',status:'CO_ONLY',documents:[]},
    {order:'000000000789',status:'UNVERIFIED',documents:[]},
  ]}};
  const html = render(result);
  assert.match(html,/<button[^>]*aria-haspopup="dialog"[^>]*>Lihat laporan<\/button>/);
  assert.match(html,/<dialog[^>]*>[\s\S]*<table[^>]*>[\s\S]*No\. order[\s\S]*No\. dokumen FI/);
  assert.match(html,/7 order dari KOC4 · 1 order dengan FI terverifikasi/);
  for(const expected of ['>123<','0001000017','Tidak ada FI tertaut','>789<','Belum terverifikasi','4 order lainnya belum terverifikasi'])assert.ok(html.includes(expected),expected);
  assert.doesNotMatch(html,/href=|tabindex="-1"/);
});
