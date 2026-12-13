import { decimal, ZERO } from '../../../cost-fluctuation/analysis/math';
import { evidenceCategories, MAX_DOCUMENT_REFERENCES, type AgentEvidenceAccount, type EvidenceCategory, type EvidencePlan } from './model';

const money=/^-?(?:0|[1-9]\d{0,17})\.\d{2}$/;
const ref=/^\d{10}$/;
const item=/^\d{3,6}$/;
const notNegative=/^\d{1,16}(?:\.\d{1,6})?$/;

// The installed adapter must extract these typed fields from an approved read-only SAP report.
// Classification is driven by a verified reversal link or an administered document-type mapping,
// never by the posting text or a vendor name.
export type SapEvidenceLine={
  companyCode:string;gl:string;year:number;period:number;currency:string;
  document:string;lineItem:string;documentType:string;reversalOf?:string;amount:string;
};

export type SapEvidenceReceipt={companyCode:string;gl:string;year:number;period:number;currency:string;rowCount:number};
export function compactSapDocumentEvidence(plan:EvidencePlan,lines:SapEvidenceLine[],receipts:SapEvidenceReceipt[],
  mapping:ReadonlyMap<string,EvidenceCategory>):AgentEvidenceAccount[] {
  const accounts=new Map(plan.accounts.map(a=>[a.gl,{before:ZERO,after:ZERO,groups:new Map<EvidenceCategory,ReturnType<typeof decimal>>(),
    byDocument:new Map<string,{year:number;document:string;kind:EvidenceCategory;month:'before'|'after';amount:ReturnType<typeof decimal>}>()}]));
  const countKey=(gl:string,year:number,period:number)=>`${gl}:${year}:${period}`;
  const counts=new Map<string,number>(plan.accounts.flatMap(({gl})=>[plan.current,plan.previous].map(p=>[countKey(gl,p.fiscalYear,p.fiscalPeriod),0] as const)));
  const seen=new Set<string>();
  for(const row of lines){
    const account=accounts.get(row.gl);
    const is=(p:EvidencePlan['current'])=>p.fiscalYear===row.year&&p.fiscalPeriod===row.period;
    const month=is(plan.current)?'after':is(plan.previous)?'before':null;
    if(!account||row.companyCode!==plan.companyCode||row.currency!==plan.currency||!month||!ref.test(row.document)
      ||!item.test(row.lineItem)||!/^[A-Z0-9]{2}$/.test(row.documentType)||!money.test(row.amount)
      ||(row.reversalOf!==undefined&&(!ref.test(row.reversalOf)||row.reversalOf===row.document)))throw new Error('SAP_SCOPE_OR_LAYOUT_MISMATCH');
    const lineKey=`${row.year}:${row.document}:${row.lineItem}:${row.gl}`;
    if(seen.has(lineKey))throw new Error('DUPLICATE_SAP_LINE');seen.add(lineKey);
    const scope=countKey(row.gl,row.year,row.period);
    counts.set(scope,(counts.get(scope)??0)+1);
    const kind=row.reversalOf?'REVERSAL':mapping.get(row.documentType)??'OTHER';
    if(!evidenceCategories.includes(kind))throw new Error('INVALID_DOCUMENT_TYPE_MAPPING');
    const amount=decimal(row.amount);
    account[month]=account[month].add(amount);
    account.groups.set(kind,(account.groups.get(kind)??ZERO).add(month==='after'?amount:amount.neg()));
    const key=`${row.year}:${row.document}`;
    const doc=account.byDocument.get(key);
    if(doc&&(doc.month!==month||doc.kind!==kind))throw new Error('DOCUMENT_IDENTITY_CONFLICT');
    account.byDocument.set(key,{year:row.year,document:row.document,kind,month,amount:(doc?.amount??ZERO).add(amount)});
  }
  for(const receipt of receipts){
    const key=countKey(receipt.gl,receipt.year,receipt.period);
    if(receipt.companyCode!==plan.companyCode||receipt.currency!==plan.currency||!counts.has(key)
      ||receipt.rowCount!==counts.get(key))throw new Error('SAP_RECEIPT_MISMATCH');
    counts.delete(key);
  }
  if(counts.size)throw new Error('INCOMPLETE_SAP_RECEIPTS');
  return [...accounts].map(([gl,row])=>({gl,before:row.before.toFixed(2),after:row.after.toFixed(2),
    classification:evidenceCategories.filter(kind=>row.groups.has(kind)).map(kind=>({kind,delta:row.groups.get(kind)!.toFixed(2)})),
    references:[...row.byDocument.values()].filter(doc=>!doc.amount.isZero())
      .sort((a,b)=>b.amount.abs().cmp(a.amount.abs())||a.year-b.year||a.document.localeCompare(b.document))
      .slice(0,MAX_DOCUMENT_REFERENCES).map(({year,document,kind,month})=>({year,document,kind,month})),
  }));
}

type QuantityCost={quantity:string;amount:string;unit:string;currency:string};
export function bridgePriceVolume(before:QuantityCost,after:QuantityCost,expectedTbDelta:string){
  if(before.unit!==after.unit||before.currency!==after.currency||!before.unit||before.currency!=='IDR'
    ||![before.quantity,after.quantity].every(value=>notNegative.test(value)&&decimal(value).gt(0))
    ||![before.amount,after.amount,expectedTbDelta].every(value=>money.test(value)))return null;
  const q0=decimal(before.quantity),q1=decimal(after.quantity);
  const p0=decimal(before.amount).div(q0),p1=decimal(after.amount).div(q1);
  const volume=decimal(q1.sub(q0).mul(p0).toFixed(2));
  const price=decimal(q1.mul(p1.sub(p0)).toFixed(2));
  return {unit:before.unit,beforePrice:p0.toFixed(4),afterPrice:p1.toFixed(4),volume:volume.toFixed(2),price:price.toFixed(2),
    remainder:decimal(expectedTbDelta).sub(volume).sub(price).toFixed(2)};
}
