import { Prisma } from '@prisma/client';

/** Excel can serialize more binary digits than the compact evidence schema
 * allows. Normalize this evidence value without changing engine arithmetic. */
export function normalizeWorkbookAuditValue(raw: string | null | undefined): string | null {
  const value=raw?.trim();
  if(!value) return null;
  if(!/^-?\d+(?:\.\d+)?(?:e[+-]?\d{1,3})?$/i.test(value)) return value;
  const numeric=new Prisma.Decimal(value);
  if(!numeric.isFinite()||numeric.abs().gte('10000000000000000000000')) return value;
  return numeric.toFixed(8,Prisma.Decimal.ROUND_HALF_UP).replace(/(?:\.0+|(\.\d*?[1-9])0+)$/,'$1');
}
