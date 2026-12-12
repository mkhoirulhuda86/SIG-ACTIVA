export const fluctuationDashboardHref = '/cost-fluctuation';
export const materialityDashboardHref = `${fluctuationDashboardHref}?tab=materialitas`;

export function resolveFluctuationDashboardView(role: string | undefined, tab: string | string[] | undefined) {
  const canEditMateriality = role === 'ADMIN_SYSTEM';
  return { canEditMateriality, showMateriality: canEditMateriality && tab === 'materialitas' };
}
