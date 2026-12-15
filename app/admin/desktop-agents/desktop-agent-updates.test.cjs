const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const test=require('node:test');
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const ts=require('typescript');
const source=readFileSync(require.resolve('./DesktopAgentUpdates.tsx'),'utf8');
const moduleFixture={exports:{}};
new Function('require','module','exports',ts.transpileModule(source,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS}}).outputText)(require,moduleFixture,moduleFixture.exports);
const page=(listing,props={})=>renderToStaticMarkup(React.createElement(moduleFixture.exports.default,{listing,loading:false,readFailed:false,onRefresh(){},onQueue:async()=>{},...props}));
test('only approved releases appear and initial update cannot be sent',()=>{
 const html=page({releases:[{id:'release-1',version:'1.2.3',sequence:3}],devices:[{id:'a',name:'PC Aktif',version:'1.2.2',highestSequence:2,online:true,eligible:true},{id:'b',name:'PC Lama',version:null,highestSequence:null,online:true,eligible:false}],progress:[]});
 assert.match(html,/1\.2\.3/);
 assert.match(html,/Belum siap OTA/);
 assert.match(html,/<button[^>]*disabled=""[^>]*>Tinjau update \(0\)/);
 assert.match(html,/aria-label="Update Desktop Agent PC Aktif"/);
 assert.match(html,/Perlu update/);
 assert.doesNotMatch(html,/Update Desktop Agent PC Lama|Kirim update|Bearer|https:/);
});
test('status verified and rollbacks are distinct; no count is made up from missing data',()=>{
 const html=page({releases:[],devices:[],progress:[{deviceId:'a',deviceName:'PC A',releaseId:'r',releaseVersion:'1.2.3',state:'VERIFIED'},{deviceId:'b',deviceName:'PC B',releaseId:'r',releaseVersion:'1.2.3',state:'ROLLED_BACK'}]});
 assert.match(html,/Versi baru terverifikasi/);
 assert.match(html,/Kembali ke versi sebelumnya/);
 assert.match(html,/Belum ada paket resmi/);
 assert.match(page(null,{readFailed:true}),/role="alert"/);
});

test('up-to-date, higher sequence and already-assigned devices have no update button',()=>{
 const html=page({releases:[{id:'r',version:'2.0.0',sequence:9}],devices:[
  {id:'a',name:'Terkini',version:'2.0.0',highestSequence:9,online:true,eligible:true},
  {id:'b',name:'Lebih Baru',version:'2.0.1',highestSequence:10,online:true,eligible:true},
  {id:'c',name:'Dalam Antrean',version:'1.0.0',highestSequence:1,online:true,eligible:false},
  {id:'d',name:'Offline',version:'1.0.0',highestSequence:1,online:false,eligible:false}
 ],progress:[{deviceId:'c',deviceName:'Dalam Antrean',releaseId:'r',releaseVersion:'2.0.0',state:'QUEUED'}]});
 assert.doesNotMatch(html,/Update Desktop Agent (Terkini|Lebih Baru|Dalam Antrean)/);
 assert.match(html,/aria-label="Update Desktop Agent Offline"[^>]*disabled=""/);
 assert.match(html,/Lihat progres update/);
});
