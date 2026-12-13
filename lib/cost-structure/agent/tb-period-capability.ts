import type { Prisma } from '@prisma/client';
import { isProductionTbMultiPeriodEnabled, availableProductionTbScopes } from './tb-production-release';
import type { TbJobScope } from './tb-protocol';

type Tx=Pick<Prisma.TransactionClient,'$queryRaw'|'$executeRaw'>;

// Protocol capability is persisted only after authentication and device row lock.
export async function savePairedTbCapability(tx:Tx,id:string,scopes:TbJobScope[],now:Date){
  if(!isProductionTbMultiPeriodEnabled())return;
  await tx.$executeRaw`INSERT INTO public.cost_tb_agent_period_capability (device_id, scopes, checked_at)
    VALUES (${id}, ${JSON.stringify(scopes)}::jsonb, ${now})
    ON CONFLICT (device_id) DO UPDATE SET scopes=EXCLUDED.scopes,checked_at=EXCLUDED.checked_at
    WHERE cost_tb_agent_period_capability.checked_at <= EXCLUDED.checked_at
      AND (cost_tb_agent_period_capability.scopes IS DISTINCT FROM EXCLUDED.scopes
        OR cost_tb_agent_period_capability.checked_at < EXCLUDED.checked_at-interval '30 seconds')`;
}

export async function selectablePairedTbScopes(tx:Tx,id:string,now=new Date()){
  if(!isProductionTbMultiPeriodEnabled())return availableProductionTbScopes(undefined,undefined,now);
  const [row]=await tx.$queryRaw<{scopes:unknown;checked_at:Date}[]>`SELECT scopes, checked_at
    FROM public.cost_tb_agent_period_capability WHERE device_id=${id}`;
  return availableProductionTbScopes(row?.scopes,row?.checked_at,now);
}
