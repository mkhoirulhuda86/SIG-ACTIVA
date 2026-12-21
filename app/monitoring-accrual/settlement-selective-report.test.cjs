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

const summary={candidateCount:78,successfulCount:76,
  skippedTestOrders:['000000000101'],failedPostingOrders:['000000000102'],unresolvedCount:0,
  errorAccounts:[{order:'000000000102',phase:'POSTING',glAccounts:['0000600123','611111']}]};

test('the status uses the exact count pattern and sums both verified error phases',()=>{
  const html=render(ui.SettlementHistoryNote,{preparedOrderCount:77,result:{status:'ACTUAL_EXCEPTION',
    orders:77,executed:true,orderSummary:summary}});
  assert.equal(html,'<span>78 order • 76 berhasil • 2 eror</span>');
});

test('exception table separates Test Run and posting; missing GL is not guessed',()=>{
  const text=render(ui.SettlementOrderDetails,{summary});
  assert.match(text,/<th scope="col"[^>]*>No order/);
  assert.match(text,/<th scope="col"[^>]*>Status eror/);
  assert.match(text,/<th scope="col"[^>]*>GL akun eror/);
  assert.match(text,/000000000101<\/th><td[^>]*>Test Run<\/td><td[^>]*>Belum terbaca/);
  assert.match(text,/000000000102<\/th><td[^>]*>Posting<\/td><td[^>]*>0000600123, 611111/);
});

test('unknown selective success never falls back to the posting or candidate count',()=>{
  const shown=render(ui.SettlementHistoryNote,{preparedOrderCount:77,result:{status:'ACTUAL_EXCEPTION',orders:77,
    executed:true,orderSummary:{...summary,successfulCount:null,unresolvedCount:null}}});
  assert.match(shown,/78 order • jumlah berhasil belum terbaca • 2 eror/);
  assert.doesNotMatch(shown,/77 berhasil|78 berhasil/);
});

test('an exception with unidentified orders is not presented as zero errors',()=>{
  const shown=render(ui.SettlementHistoryNote,{preparedOrderCount:78,result:{status:'ACTUAL_EXCEPTION',orders:78,
    executed:true,orderSummary:{candidateCount:78,successfulCount:null,unresolvedCount:null,skippedTestOrders:[],failedPostingOrders:[]}}});
  assert.match(shown,/eror belum teridentifikasi/);
  assert.doesNotMatch(shown,/0 eror/);
});
