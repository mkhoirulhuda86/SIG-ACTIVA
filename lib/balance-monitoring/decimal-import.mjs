// Canonicalize decimal or scientific input without arithmetic rounding.
export function exactDecimal(value,{maxInteger=26,maxScale=12}={}){
  if(typeof value!=='string'&&typeof value!=='number')throw Error('Missing or invalid amount');
  if(typeof value==='number'&&!Number.isFinite(value))throw Error('Invalid amount');
  const text=String(value).trim();
  const m=/^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if(!m)throw Error('Invalid decimal');
  const exp=Number(m[4]??0);if(!Number.isSafeInteger(exp)||Math.abs(exp)>100||text.length>256)throw Error('Decimal exponent out of range');
  const digits=m[2]+(m[3]??''),point=m[2].length+exp;
  let whole=point<=0?'0':digits.slice(0,point).padEnd(point,'0');
  let frac=point<=0?'0'.repeat(-point)+digits:digits.slice(point);
  whole=whole.replace(/^0+(?=\d)/,'');frac=frac.replace(/0+$/,'');
  if(whole.length>maxInteger||frac.length>maxScale)throw Error('Amount exceeds decimal storage precision');
  return (m[1]==='-'&&(whole!=='0'||frac)?'-':'')+whole+(frac?'.'+frac:'');
}
export const localAmount=v=>exactDecimal(v,{maxInteger:26,maxScale:12});
// Raw document currency is stored as JSON string, not the DECIMAL local balance column.
export const documentAmount=v=>exactDecimal(v,{maxInteger:30,maxScale:30});
