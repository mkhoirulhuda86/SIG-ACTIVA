import { cookies } from 'next/headers';
import { getSessionCookieName } from '@/lib/session';
import { verifyCostStructureReadSession, isCostStructureAuthorized } from '@/lib/cost-structure/auth';
import CostModuleFrame from '@/app/components/CostModuleFrame';
import { isPlantDemo } from '@/lib/cost-structure/plant-cost/demo';
import PlantCostDashboard from './plant-cost-dashboard';

export default async function Page() {
  const jar = await cookies();
  const user = await verifyCostStructureReadSession(jar.get(getSessionCookieName())?.value);
  return <CostModuleFrame title="Biaya per Plant" contentClassName="p-4 sm:p-6 lg:p-8">
    <PlantCostDashboard demo={isPlantDemo()} canPublish={!!user && isCostStructureAuthorized(user.role, 'REVIEW')} />
  </CostModuleFrame>;
}