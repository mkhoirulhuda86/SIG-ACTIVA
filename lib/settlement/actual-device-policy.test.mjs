import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { settlementDeviceIds, scopeSettlementDevice } from './actual-device-policy.ts';
import { hasSelectedAgentDevice, selectableAgentDevices } from '../desktop-agent/device-picker.ts';
import * as resultLogic from './actual-result.ts';

const primary='00000000-0000-4000-8000-000000000001';
const additional='00000000-0000-4000-8000-000000000002';
const other='00000000-0000-4000-8000-000000000003';

test('default remains a single device; extra ids are explicit, strict, and deduplicated',()=>{
  assert.deepEqual(settlementDeviceIds(primary),[primary]);
  assert.deepEqual(settlementDeviceIds(primary,''),[primary]);
  assert.deepEqual(settlementDeviceIds(primary,additional+', '+primary),[primary,additional]);
  assert.equal(settlementDeviceIds(primary,additional+', typo'),null);
  assert.equal(settlementDeviceIds('not-a-pairing-id',additional),null);
});
test('same shared picker excludes revoked devices and only validates selectable ids',()=>{
  const pairs=[{id:primary,name:'PC Zebra'},{id:additional,name:'PC Alpha',revokedAt:new Date()},{id:other,name:'PC HPP saja'}];
  assert.deepEqual(selectableAgentDevices(pairs,[primary,additional]).map(x=>x.id),[primary]);
  assert.equal(hasSelectedAgentDevice(pairs,additional),false);
  assert.equal(hasSelectedAgentDevice(pairs,''),false);
  assert.equal(hasSelectedAgentDevice(pairs,primary),true);
});
test('secondary authenticated device receives its own manual route only',()=>{
  const options={deviceId:primary,dailyEnabled:true,eligibleDeviceIds:[primary,additional]};
  assert.equal(scopeSettlementDevice(options,primary)?.dailyEnabled,true);
  assert.deepEqual(scopeSettlementDevice(options,additional),{...options,deviceId:additional,dailyEnabled:false});
  assert.equal(scopeSettlementDevice(options,other),null);
});
test('posting guard stays server-only in Preview; both modules reuse the same device picker',()=>{
  const raw=path=>readFileSync(new URL('../../'+path,import.meta.url),'utf8');
  const operator=raw('app/api/settlement-actual/route.ts');
  assert.match(operator,/VERCEL_ENV==='preview'[\s\S]+postingEnabled:false/);
  assert.match(operator,/export async function POST[\s\S]+const cfg=config\(\)[\s\S]+scopeSettlementDevice/);
  assert.match(raw('app/api/settlement-actual/agent/route.ts'),/scopeSettlementDevice\(main,await device\(req\)\)/);
  assert.match(raw('app/monitoring-accrual/SettlementActualPanel.tsx'),/DesktopAgentDevicePicker/);
  assert.match(raw('app/hpp-cost-intelligence/sap-sync/HppSync.tsx'),/DesktopAgentDevicePicker/);
});

test('rendered preview offers only active choices, names the selected device, and cannot confirm',async()=>{
  const [{default:ts},{createElement},jsxRuntime,{renderToStaticMarkup}]=await Promise.all([
    import('typescript'),import('react'),import('react/jsx-runtime'),import('react-dom/server'),
  ]);
  const raw=path=>readFileSync(new URL('../../'+path,import.meta.url),'utf8');
  const moduleOf=(path,bindings)=>{
    const out=ts.transpileModule(raw(path),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
    const module={exports:{}};
    new Function('require','module','exports',out)(key=>{
      assert.ok(key in bindings,key);return bindings[key];
    },module,module.exports);
    return module.exports;
  };
  const policy={selectableAgentDevices,hasSelectedAgentDevice};
  const picker=moduleOf('components/DesktopAgentDevicePicker.tsx',{'react/jsx-runtime':jsxRuntime,'@/lib/desktop-agent/device-picker':policy});
  const devices=[{id:primary,name:'Agent SAP A',revokedAt:null},{id:additional,name:'Agent SAP B',revokedAt:null},{id:other,name:'Revoked',revokedAt:'2026-12-11'}];
  let index=0;
  let postingEnabled=false;
  let review={company:'2000',year:2026,period:12,deviceId:additional};
  const {default:Panel}=moduleOf('app/monitoring-accrual/SettlementActualPanel.tsx',{
    'react':{useEffect:()=>{},useRef:()=>({current:null}),useState:()=>[[null,{postingEnabled,defaultDeviceId:primary,devices,companies:['2000'],jobs:[]},'2000',additional,review,false,'',false,0,false,null][index++],()=>{}]},
    'react/jsx-runtime':jsxRuntime,'@/components/DesktopAgentDevicePicker':picker,'@/lib/desktop-agent/device-picker':policy,
    '@/lib/settlement/actual-result':resultLogic,
  });
  const html=renderToStaticMarkup(createElement(Panel,{open:true,year:'2026',period:'12'}));
  assert.match(html,/Agent SAP A/);
  assert.match(html,/<strong>Agent SAP B<\/strong>/);
  assert.doesNotMatch(html,/Revoked/);
  assert.doesNotMatch(html,/>Konfirmasi posting<\/button>/);
  postingEnabled=true;review=null;index=0;
  const run=renderToStaticMarkup(createElement(Panel,{open:true,year:'2026',period:'12',onFiscalChange:()=>{}}));
  assert.match(run,/aria-haspopup="dialog"[^>]*>Run Settlement<\/button>/);
  assert.doesNotMatch(run,/Siapkan Production Run|>Konfirmasi posting<\/button>/);
  assert.match(run,/Periode fiskal/);
  assert.match(run,/<h3[^>]*>Settlement Manual<\/h3>/);
  assert.doesNotMatch(run,/<h3[^>]*>Production Run<\/h3>/);
  review={company:'2000',year:2026,period:12,deviceId:additional};index=0;
  const confirm=renderToStaticMarkup(createElement(Panel,{open:true,year:'2026',period:'12',onFiscalChange:()=>{}}));
  assert.match(confirm,/<dialog[^>]*>[\s\S]*>Konfirmasi posting<\/button>/);
  assert.match(raw('app/monitoring-accrual/SettlementActualPanel.tsx'), /deviceId\?\?\(hasSelectedAgentDevice\(data.devices,data.defaultDeviceId\)\?data.defaultDeviceId/);
});
