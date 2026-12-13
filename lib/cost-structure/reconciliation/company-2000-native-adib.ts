import {Prisma} from '@prisma/client';
import type {ParsedSourceRow} from '../parsers/types';
import {classifySourceRow,normalizedControlLabel} from './source-control-registry';

// Independently verified native ADUM statistical rows, not cost GLs. The
// compiler projects one Debit marker after the combined sections, losing the
// original row boundary. Never infer other statistical classifications.
const ADUM_STATISTICS=new Set(['71430002','71460001']);

export function nativeAdib2000CostControl(rows:ParsedSourceRow[]) {
 const excluded=new Set<ParsedSourceRow>();
 const detailGl=new Set(rows.filter(r=>r.logicalSourceCode==='AUDIT_RINCIAN')
   .map(r=>r.rawDataJson.COLUMN_1?.trim()).filter(Boolean));
 const tbGl=new Set(rows.filter(r=>r.logicalSourceCode==='TB').map(r=>r.coaCodeRaw));
 for(const code of ['CC_ADUM','CC_PASAR'] as const){
   const source=rows.filter(r=>r.logicalSourceCode===code);
   const controls=source.filter(r=>classifySourceRow(r).kind==='REPORTED_TOTAL');
   const debit=controls[0];
   if(controls.length!==1||!debit||normalizedControlLabel(debit.descriptionRaw)!=='DEBIT'||debit.amount===null)
     throw new Error('Native Adib requires one independent Debit control: '+code);
   const seen=new Set<string>();
   let total=new Prisma.Decimal(0);
   for(const row of source){
     if(classifySourceRow(row).kind!=='DETAIL')continue;
     const gl=row.coaCodeRaw!;
     if(!/^\d{8}$/.test(gl)||seen.has(gl)||row.sourceRowNumber>=debit.sourceRowNumber)
       throw new Error('Native Adib G/L layout is not unique within Debit section: '+code);
     seen.add(gl);
     if(code==='CC_ADUM'&&ADUM_STATISTICS.has(gl)&&tbGl.has(gl)&&!detailGl.has(gl))
       excluded.add(row);
     else total=total.add(row.amount!);
   }
   if(!seen.size||!total.eq(debit.amount))throw new Error('Native Adib Debit does not reconcile: '+code);
 }
 return excluded;
}
