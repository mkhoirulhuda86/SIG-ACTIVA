import { Prisma } from '@prisma/client';

const zero = () => new Prisma.Decimal(0);
const sum = (items: readonly Prisma.Decimal[]) => items.reduce((a,b)=>a.add(b),zero());

/** The workbook deducts Mortar and then applies explicit, signed HPP basis
 * adjustments. Company/period corrections must come from the selected job;
 * neither the November Building deduction nor the handak correction is global. */
export function calculateTb7000HppBasis(group5: Prisma.Decimal, mortar: Prisma.Decimal, corrections: readonly Prisma.Decimal[]) {
  return group5.sub(mortar).add(sum(corrections)).toDecimalPlaces(2,Prisma.Decimal.ROUND_HALF_UP);
}

/** Adib M3: unit DMO = price × rate; coal = quantity × unit DMO;
 * landed/inbound = SAP amount − coal. Aggregate before rounding. */
export function calculateTb7000CoalComponents(
  inputs: readonly {quantity:Prisma.Decimal; dmoPrice:Prisma.Decimal; rate:Prisma.Decimal; sapAmount:Prisma.Decimal}[],
) {
  if (inputs.length!==2) throw new Error('Expected two verified TB 7000 coal material inputs.');
  const rows = inputs.map(({quantity,dmoPrice,rate,sapAmount})=>{
    if ([quantity,dmoPrice,rate,sapAmount].some(x=>!x.isFinite())) throw new Error('Invalid TB 7000 coal input.');
    const coal = quantity.mul(dmoPrice).mul(rate);
    return {coal,inbound:sapAmount.sub(coal)};
  });
  return { rows, coal:sum(rows.map(x=>x.coal)), inbound:sum(rows.map(x=>x.inbound)) };
}
