import type {DesktopMaster} from './desktop-workbook';

const groupNature=(group:string,nature:string)=>group==='HPP'
  ? /^H(?:0[1-9]|1[0-5])$/.test(nature)
  : (group==='ADUM'||group==='PASAR')&&/^N0[1-9]$/.test(nature);

// Only workbook-addressable, active detail rows; aggregate/residual rows are not selectable.
export function tb7000FormAdjustmentTargets(master:DesktopMaster){
  if(master.scope.companyCode!=='7000')return [];
  return master.natures.filter(n=>n.active&&n.calculationType==="MAPPED"&&groupNature(n.groupCode,n.natureCode))
    .map(n=>({groupId:n.costGroupId,natureId:n.natureId,groupName:n.groupLabel||n.groupCode,
      natureName:n.natureLabel||n.natureCode}));
}

function note(value:unknown){
  if(typeof value!=='string')return null;
  const text=value.trim();
  return text.length>=5&&text.length<=160&&!/[\u0000-\u001f\u007f]/.test(text)&&!/^[=+@-]/.test(text)?text:null;
}

/** This creates an immutable input for the current job, not a master adjustment. */
export function appendTb7000FormAdjustment(master:DesktopMaster,value:unknown):DesktopMaster {
  return appendScopedTbFormAdjustment(master,value,tb7000FormAdjustmentTargets(master));
}

export function appendScopedTbFormAdjustment(master:DesktopMaster,value:unknown,
  targets:ReturnType<typeof tb7000FormAdjustmentTargets>):DesktopMaster {
  if(value===undefined||value===null)return master;
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Penyesuaian job tidak valid.');
  const {groupId,natureId,amount,reason,reference}=value as Record<string,unknown>;
  if(Object.keys(value).length!==5||!Number.isSafeInteger(groupId)||!Number.isSafeInteger(natureId)||
      typeof amount!=='string')throw new Error('Lengkapi grup, subgrup, nominal, alasan dan referensi.');
  const matches=master.natures.filter(n=>n.costGroupId===groupId&&n.natureId===natureId);
  if(matches.length!==1||!targets.some(n=>n.groupId===groupId&&n.natureId===natureId))
    throw new Error('Subgrup penyesuaian tidak tersedia untuk periode ini.');
  const parsed=/^(-?)(0|[1-9]\d{0,11})(?:[.,](\d{1,2}))?$/.exec(amount.trim());
  if(!parsed||!(Number(parsed[2])||Number(parsed[3]||0)))throw new Error('Nominal penyesuaian harus bukan nol, maksimal dua desimal.');
  const explanation=note(reason),ref=note(reference);
  if(!explanation||!ref)throw new Error('Alasan dan referensi penyesuaian harus valid.');
  const target=matches[0];
  const nextId=master.adjustments.reduce((max,a)=>Math.max(a.adjustmentId,max),0)+1;
  if(!Number.isSafeInteger(nextId)||nextId>2_147_483_647)throw new Error('Identitas penyesuaian job tidak tersedia.');
  return {...master,adjustments:[...master.adjustments,{adjustmentId:nextId,impactKind:target.groupCode==='HPP'?'HPP_BASIS_AND_NATURE':'NATURE',
    costGroupId:target.costGroupId,natureId:target.natureId,groupCode:target.groupCode,
    natureCode:target.natureCode,coaId:null,amount:parsed[1]+parsed[2]+'.'+(parsed[3]||'').padEnd(2,'0'),
    reason:'Input form TB: '+explanation,reference:ref,targetActive:true,natureCalculationType:target.calculationType}]};
}
