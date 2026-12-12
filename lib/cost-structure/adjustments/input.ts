export const IMPACTS = ['NATURE','HPP_BASIS_AND_NATURE'] as const;
export type ImpactKind = (typeof IMPACTS)[number];

export function parseAdjustmentDraft(input:unknown) {
  if(!input||typeof input!=='object'||Array.isArray(input))return null;
  const b=input as Record<string,unknown>;
  if(b.direction!=='ADD'&&b.direction!=='SUBTRACT')return null;
  if(Object.keys(b).some(k=>!['groupId','natureId','direction','amount','reason','reference','coaCode','coalSourceUploadId'].includes(k)))return null;
  if(typeof b.groupId!=='number'||!Number.isSafeInteger(b.groupId)||b.groupId<=0)return null;
  if(typeof b.natureId!=='number'||!Number.isSafeInteger(b.natureId)||b.natureId<=0)return null;
  if(b.coaCode!==undefined&&b.coaCode!==''&&(typeof b.coaCode!=='string'||!/^[0-9]{8}$/.test(b.coaCode)))return null;
  if(typeof b.amount!=='string'||!/^(?:[1-9]\d{0,17}|0)(?:\.\d{1,2})?$/.test(b.amount))return null;
  const [units,fraction='']=b.amount.split('.');
  if(units==='0'&&!/[1-9]/.test(fraction))return null;
  if(b.coalSourceUploadId!==undefined&&(typeof b.coalSourceUploadId!=='number'||!Number.isSafeInteger(b.coalSourceUploadId)||b.coalSourceUploadId<=0))return null;
  const reason=typeof b.reason==='string'?b.reason.trim():''; const reference=typeof b.reference==='string'?b.reference.trim():'';
  if(reason.length<5||reason.length>500||reference.length<2||reference.length>200)return null;
  return {groupId:b.groupId,natureId:b.natureId,coaCode:b.coaCode?String(b.coaCode):null,amount:(b.direction==='SUBTRACT'?'-':'')+units+'.'+fraction.padEnd(2,'0'),reason,reference,coalSourceUploadId:b.coalSourceUploadId as number|undefined};
}
export type AdjustmentDraft = NonNullable<ReturnType<typeof parseAdjustmentDraft>>;
export function isCoalAdjustmentTarget(company:string,category:string,natureType:string,natureCode?:string,natureRule?:string|null):boolean {
  return company==='7000'&&category==='HPP'&&natureType==='FORMULA'&&
    ((natureCode==='H04'&&natureRule==='COAL_7000_EXISTING')||(natureCode==='H05'&&natureRule==='COAL_INBOUND_7000_EXISTING'));
}
export function impactFromTarget(company:string,category:string,natureType:string,natureCode?:string,natureRule?:string|null):ImpactKind|null {
  if(isCoalAdjustmentTarget(company,category,natureType,natureCode,natureRule))return 'HPP_BASIS_AND_NATURE';
  if(natureType!=='MAPPED'||!['ADUM','PASAR','HPP'].includes(category))return null;
  if(category==='HPP')return company==='7000'?'HPP_BASIS_AND_NATURE':null;
  return company==='2000'||company==='7000'?'NATURE':null;
}
