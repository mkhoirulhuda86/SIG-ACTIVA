import type { Prisma } from '@prisma/client';

export async function lockAdjustmentPeriod(tx:Prisma.TransactionClient,periodId:number){
  await tx.$queryRaw`SELECT id FROM public.cost_periods WHERE id=${periodId} FOR UPDATE`;
}
