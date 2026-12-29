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

const historicalAnnotation={
  source:'RECONCILIATION_AFTER_ACTUAL',
  testedAfterOriginalPosting:true,
  originalPostingSuccessVerified:false,
  observedAt:'2026-12-22T06:37:28+07:00',
  latestKoc4ObservedAt:'2026-12-22T06:13:18+07:00',
  candidateCount:1,notInLatestKoc4Count:77,
  errors:[{order:'101',phase:'TEST_RUN',glAccounts:['0000600123'],
    messageCode:'KD503',message:'Complete allocation structure PM'}],
  evidenceSha256:{private:'DO_NOT_RENDER_EVIDENCE_HASH'},
};

test('historical follow-up remains distinct from original posting and KOC4 counts are not successes',()=>{
  const followUp=ui.readSettlementFollowUp(historicalAnnotation,78);
  assert.ok(followUp);
  assert.equal(followUp.testSummary.successfulCount,null);
  assert.equal(followUp.testSummary.failedPostingOrders.length,0);
  const text=render(ui.SettlementOrderDetails,{summary:{...summary,skippedTestOrders:[],failedPostingOrders:[]},followUp});
  assert.match(text,/Test Run lanjutan/);
  assert.equal((text.match(/<table\b/g)||[]).length,1);
  assert.equal((text.match(/scope="col"/g)||[]).length,3);
  assert.match(text,/000000000101<\/th><td[^>]*>Test Run lanjutan<\/td><td[^>]*>0000600123/);
  assert.doesNotMatch(text,/77 berhasil|rekonsiliasi KOC4|Pesan SAP|KD503|DO_NOT_RENDER_EVIDENCE_HASH/);
});

test('unverified source, counts and wrong phases cannot become a historical follow-up',()=>{
  assert.equal(ui.readSettlementFollowUp({...historicalAnnotation,source:'OTHER'},78),null);
  assert.equal(ui.readSettlementFollowUp({...historicalAnnotation,originalPostingSuccessVerified:true},78),null);
  assert.equal(ui.readSettlementFollowUp({...historicalAnnotation,notInLatestKoc4Count:79},78),null);
  assert.equal(ui.readSettlementFollowUp({...historicalAnnotation,errors:[{...historicalAnnotation.errors[0],phase:'POSTING'}]},78),null);
});

test('user-approved KOC4 reconciliation uses 77 successes while retaining Test Run phase',()=>{
  const approved={...historicalAnnotation,successBasis:'USER_APPROVED_KOC4_RECONCILIATION',userApprovedSuccessCount:77};
  const base={candidateCount:78,successfulCount:77,skippedTestOrders:[],failedPostingOrders:[],unresolvedCount:1};
  const result={status:'ACTUAL_EXCEPTION',orders:78,executed:true,orderSummary:base,followUpTest:approved};
  assert.equal(render(ui.SettlementHistoryNote,{result}),'<span>78 order • 77 berhasil • 1 eror</span>');
  const normalized=ui.readSettlementFollowUp(approved,78,77);
  assert.equal(normalized.approvedSuccessCount,77);
  const detail=render(ui.SettlementOrderDetails,{summary:base,followUp:normalized});
  assert.equal((detail.match(/<table\b/g)||[]).length,1);
  assert.doesNotMatch(detail,/77 berhasil|rekonsiliasi KOC4|Pesan SAP|KD503/);
  assert.match(detail,/000000000101<\/th><td[^>]*>Test Run lanjutan/);
  assert.equal(ui.readSettlementFollowUp(approved,78,null),null);
  assert.equal(ui.readSettlementFollowUp({...approved,userApprovedSuccessCount:76},78,77),null);
  assert.equal(ui.readSettlementFollowUp({...approved,notInLatestKoc4Count:76},78,77),null);
  assert.equal(ui.readSettlementFollowUp(historicalAnnotation,78,77),null);
  assert.equal(render(ui.SettlementHistoryNote,{result:{...result,followUpTest:historicalAnnotation}}),
    '<span>78 order • 77 berhasil • eror belum teridentifikasi</span>');
});

test('historical and original errors share a single three-column table with accurate phases',()=>{
  const followUp=ui.readSettlementFollowUp(historicalAnnotation,78);
  const text=render(ui.SettlementOrderDetails,{summary,followUp});
  assert.equal((text.match(/<table\b/g)||[]).length,1);
  assert.equal((text.match(/scope="col"/g)||[]).length,3);
  assert.match(text,/000000000101<\/th><td[^>]*>Test Run<\/td>/);
  assert.match(text,/000000000102<\/th><td[^>]*>Posting<\/td>/);
  assert.match(text,/000000000101<\/th><td[^>]*>Test Run lanjutan<\/td><td[^>]*>0000600123/);
});

test('historical clean actual with verified permit shows the business success count',()=>{
  const shown=render(ui.SettlementHistoryNote,{preparedOrderCount:4,result:{status:'ACTUAL_COMPLETED',orders:4,
    executed:true,orderSummary:{candidateCount:4,successfulCount:null,unresolvedCount:null,skippedTestOrders:[],failedPostingOrders:[]}}});
  assert.equal(shown,'<span>4 order • 4 berhasil • 0 eror</span>');
});
