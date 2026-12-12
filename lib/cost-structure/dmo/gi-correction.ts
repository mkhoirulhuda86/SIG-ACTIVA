import { Prisma } from '@prisma/client';
import { calculateDmoDraft, sameDmoMaterial, type DmoDraftInput, type DmoScope, type DmoSource } from './draft';

type PeriodEvidence = DmoSource & { scope:DmoScope };
const decimal = (value:Prisma.Decimal.Value) => new Prisma.Decimal(value);
const samePeriod = (a:DmoScope,b:DmoScope) => a.companyCode===b.companyCode &&
  a.fiscalYear===b.fiscalYear && a.fiscalPeriod===b.fiscalPeriod;
const cents = (value:Prisma.Decimal) => value.toDecimalPlaces(2,Prisma.Decimal.ROUND_HALF_UP);

/** Replay an explicitly approved GI correction. An observed Medium row is not on its own approval. */
export function replayApprovedGiCorrection(input:{
  low:PeriodEvidence;
  medium:PeriodEvidence;
  approvalReference:string;
  price:DmoDraftInput;
  previousSplit:{dmoAmount:string;landedAmount:string};
  correctionAlreadyApplied?:boolean;
}){
  const {low,medium,price,previousSplit}=input;
  if(input.correctionAlreadyApplied)throw new Error('Koreksi GI sudah diterapkan.');
  if(low.scope.companyCode!=='7000'||!samePeriod(low.scope,medium.scope))
    throw new Error('Bukti GI harus dari company dan periode yang sama.');
  if(sameDmoMaterial(low.material)!=='1121000009'||sameDmoMaterial(medium.material)!=='1121000010'||
    sameDmoMaterial(price.material)!==sameDmoMaterial(low.material))
    throw new Error('Material pada koreksi GI tidak cocok.');
  const approval=input.approvalReference.trim();
  if(approval.length<5||approval.length>160||/[\u0000-\u001f\u007f]/.test(approval))
    throw new Error('Referensi persetujuan koreksi GI diperlukan.');
  if(!low.reportReference.trim()||!medium.reportReference.trim())throw new Error('Referensi bukti SAP tidak lengkap.');
  const fromSource=(value:string, regex:RegExp)=>{
    if(!regex.test(value))throw new Error('Format tonase atau nominal bukan nilai sumber yang valid.');
    return decimal(value);
  };
  const amount=/^\d{1,16}(\.\d{1,2})?$/, quantity=/^\d{1,9}(\.\d{1,6})?$/;
  const lowQ=fromSource(low.quantityTon,quantity),mediumQ=fromSource(medium.quantityTon,quantity);
  const lowValue=fromSource(low.sapAmount,amount),mediumValue=fromSource(medium.sapAmount,amount);
  if(!lowQ.gt(mediumQ)||!mediumQ.gt(0)||!lowValue.gt(0)||!mediumValue.gt(0))throw new Error('Basis koreksi GI tidak valid.');
  const previousDmo=fromSource(previousSplit.dmoAmount,amount),previousInbound=fromSource(previousSplit.landedAmount,amount);
  if(!previousDmo.gt(0)||!previousDmo.add(previousInbound).equals(lowValue))
    throw new Error('Pembagian awal tidak cocok dengan nominal SAP.');
  const adjustedQuantity=lowQ.sub(mediumQ);
  // The GI valuation uses Low Calory's own average cost, not Medium's unit price.
  const adjustedAmount=cents(lowValue.mul(adjustedQuantity).div(lowQ));
  const split=calculateDmoDraft(low.scope,{...low,quantityTon:adjustedQuantity.toFixed(6),
    sapAmount:adjustedAmount.toFixed(2)},price);
  const h04=decimal(split.dmoAmount).sub(previousDmo),h05=decimal(split.landedAmount).sub(previousInbound);
  const hpp=adjustedAmount.sub(lowValue);
  if(!h04.add(h05).equals(hpp))throw new Error('Dampak koreksi GI tidak seimbang.');
  return {rawQuantity:lowQ.toFixed(6),rawAmount:lowValue.toFixed(2),approvalReference:approval,
    correctedQuantity:adjustedQuantity.toFixed(6),correctedAmount:adjustedAmount.toFixed(2),
    removedQuantity:mediumQ.toFixed(6),evidence:{low:low.reportReference,medium:medium.reportReference},
    split,adjustment:{H04:h04.toFixed(2),H05:h05.toFixed(2),HPP:hpp.toFixed(2)}};
}
