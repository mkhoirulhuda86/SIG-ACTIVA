import {amount,date} from './import-model.mjs';
const SCALE=12;
const units=v=>{const s=amount(v),neg=s.startsWith('-'),[a,b='']=s.replace(/^[-+]/,'').split('.');return (neg?-1n:1n)*(BigInt(a)*10n**BigInt(SCALE)+BigInt(b.padEnd(SCALE,'0')));};
export function classify(row,account,baseline,movement){
  const b=date(baseline),m=date(movement),p=date(row.postingDate),c=date(row.clearingDate);
  if(!b||!m||!p||m<b||c&&c<p)throw Error('Invalid reporting dates');
  if(p>b||c&&c<=b)return null;
  const n=units(row.amountLocal),aging=(Date.parse(b)-Date.parse(p))/86400000;
  const side=account?.normalSide;
  const status=!['D','C'].includes(side)?'UNMAPPED':(side==='D'?n<0n:n>0n)?'AB':n!==0n&&aging>365?'LO':'OS';
  return {status,aging,year:Number(p.slice(0,4)),movement:c&&c<=m?'Closed':'Open',amountUnits:n,scale:SCALE,currency:row.localCurrency};
}
export function aggregate(rows){
  const result=new Map();
  for(const r of rows){
    if(!r)continue;
    const key=JSON.stringify([r.currency,r.status]);
    const a=result.get(key)??{currency:r.currency,status:r.status,baseline:0n,open:0n,closed:0n,grossOpen:0n,count:0};
    a.baseline+=r.amountUnits;a.count++;
    if(r.movement==='Open'){a.open+=r.amountUnits;a.grossOpen+=r.amountUnits<0n?-r.amountUnits:r.amountUnits;}else a.closed+=r.amountUnits;
    result.set(key,a);
  }
  return [...result.values()];
}
