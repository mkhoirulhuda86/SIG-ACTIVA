import { redirect } from 'next/navigation';
import { materialityDashboardHref } from '@/lib/cost-fluctuation/ui/dashboard-view';

export default function LegacyMaterialityRulesPage() {
  redirect(materialityDashboardHref);
}
