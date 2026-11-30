// Balance-sheet sequence from the approved Summary Acc layout.
// Ordering only: do not modify categories, balances or movement classification.
const norm=v=>String(v??'').trim().toLowerCase().replace(/\s+/g,' ');
const groups=new Map([
 ['account receivable',10],['trade receivable',10],['other receivable',20],['inventory',30],
 ['advance',40],['advances',40],['prepaid expenses',50],['prepaid expense',50],['prepaid tax',60],
 ['fix assest - net',70],['fixed asset - net',70],['fixed assets - net',70],['fixed asset',70],['fixed assets',70],
 ['account payable',80],['trade payable',80],['grir',90],['other payable (third part)',100],['other payable (rel part)',110],
 ['other payable',100],['accrual',120],['accrued expense',120],['accrued expenses',120]
]);
export function accountRank(value){const s=norm(value);if(s==='total')return 1000;if(s==='unmapped')return 990;if(groups.has(s))return groups.get(s);
 if(s.startsWith('trade ar - '))return 10;
 if(s.startsWith('other ar - '))return 20;
 if(s==='trade payable - grir')return 90;
 if(s.startsWith('trade payable - '))return 80;
 if(s.startsWith('other payable - related'))return 110;
 if(s.startsWith('other payable - '))return 100;
 return 900;
}
const partyRank=s=>/\bthird part(?:y|ies)\b/.test(s)?0:/\brelated part(?:y|ies)\b/.test(s)?1:2;
export function compareAccountGroups(a,b){return accountRank(a)-accountRank(b)||norm(a).localeCompare(norm(b),'en',{numeric:true});}
export function compareCategories(a,b){return accountRank(a)-accountRank(b)||partyRank(norm(a))-partyRank(norm(b))||norm(a).localeCompare(norm(b),'en',{numeric:true});}
export function compareReportRows(a,b){return compareCategories(a.category,b.category)||String(a.glAccount??'').localeCompare(String(b.glAccount??''),'en',{numeric:true})||String(a.companyCode??'').localeCompare(String(b.companyCode??''),'en',{numeric:true})||String(a.partyCode??'').localeCompare(String(b.partyCode??''),'en',{numeric:true})||String(a.status??'').localeCompare(String(b.status??''));}
const sheets=['AR','OR','Advance','AP','GRIR','OP ThirdPar','OP RelPar','Accrual'];
const sheetRank=s=>{const i=sheets.indexOf(s);return i<0?sheets.length:i;};
export function compareBalanceParts(a,b){return sheetRank(a.sheet)-sheetRank(b.sheet)||a.partNo-b.partNo;}
