import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as XLSX from 'xlsx';
import type { DesktopMaster } from './desktop-workbook';
import {partitionEmbedded7000Adjustments} from './workbook-embedded-adjustments';

test('does not apply booked corrections a second time to the downloaded GHoPO',()=>{
 const workbook=XLSX.utils.book_new();
 const gh:XLSX.WorkSheet={
   B3:{t:'n',v:1.4,f:'SUM(A6:A8)/1000+L3'},B19:{t:'n',v:1.2,f:'SUM(B3:B18)'},
   D18:{t:'n',v:0.8,f:'SUMIF(tb!L5:L330,5,tb!J5:J330)/1000-(SUM(tb!J20:J21)/1000)'},
   D19:{t:'n',v:0.4,f:'L3'},L3:{t:'n',v:0.4},'!ref':'A1:L21',
 };
 const tb:XLSX.WorkSheet={H20:{t:'s',v:'51300003'},H21:{t:'s',v:'51300004'},J20:{t:'n',v:100},J21:{t:'n',v:200},'!ref':'A1:L21'};
 XLSX.utils.book_append_sheet(workbook,gh,'GHoPO');XLSX.utils.book_append_sheet(workbook,tb,'tb');
 const make=(id:number,code:string,amount:string)=>({adjustmentId:id,costGroupId:1,natureId:id,
   groupCode:'HPP' as const,natureCode:code,amount,coaId:null,targetActive:true,
   natureCalculationType:'MAPPED' as const,impactKind:'HPP_BASIS_AND_NATURE' as const,reason:'fixture',reference:'fixture'});
 const a=make(1,'H17_BUILDING','-200.00'),b=make(2,'H01','400.00'),c=make(3,'H04','-10.00');
 const master:DesktopMaster={scope:{companyCode:'7000',fiscalYear:2026,fiscalPeriod:11},
   revision:1,mappings:[],natures:[],coaDirectory:[],adjustments:[a,b,c]};
 assert.deepEqual(partitionEmbedded7000Adjustments(workbook,master,'800.00'),{embedded:[b],pending:[c]});
 assert.throws(()=>partitionEmbedded7000Adjustments(workbook,{...master,adjustments:[a,c]},'800.00'),/Revisi ditahan/);
 assert.deepEqual(partitionEmbedded7000Adjustments(workbook,master,'1200.00'),{embedded:[],pending:[b,c]});
});
