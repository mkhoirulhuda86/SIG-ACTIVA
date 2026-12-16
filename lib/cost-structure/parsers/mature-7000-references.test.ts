import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { matchesFinal7000SummaryPeriod, readMatureWhrpgPrimary } from './mature-7000-references';

const numeric=(v:number,f?:string)=>({t:'n' as const,v,...(f?{f}:{})});
const summary:XLSX.WorkSheet={'!ref':'A1:B9',B1:numeric(46327),A9:{t:'s',v:'Listrik'},B9:numeric(200,'100+WHRPG!J26')};
const whrpg:XLSX.WorkSheet={'!ref':'I14:J26',
 I14:numeric(100000),I15:numeric(25000),I26:numeric(125000,'SUM(I14:I24)'),
 J14:numeric(100),J15:numeric(25),J26:numeric(125,'SUM(J14:J25)'),
};
test('mature final summary must match the selected month',()=>{
 assert.equal(matchesFinal7000SummaryPeriod(summary,2026,11),true);
 assert.equal(matchesFinal7000SummaryPeriod(summary,2026,10),false);
});
test('WHRPG requires actual final GHoPO reference and internally consistent caches',()=>{
 assert.equal(readMatureWhrpgPrimary(summary,whrpg),'125000.00');
 assert.equal(readMatureWhrpgPrimary({...summary,B9:numeric(200,'100+WHRPG!J27')},whrpg),null);
 assert.equal(readMatureWhrpgPrimary(summary,{...whrpg,J15:numeric(24)}),null);
 assert.equal(readMatureWhrpgPrimary(summary,{...whrpg,I26:numeric(125000,'SUM(I14:I14)')}),null);
});
