/** Existing dashboard summaries only. No new query, threshold, or financial calculation. */
export type DashboardPriorityInput = {
  accrual: { total: number; status: { pending: number } };
  prepaid: { total: number; status: { pending: number } };
};

export function dashboardPriorities(snapshot: DashboardPriorityInput | null) {
  const accrual = snapshot?.accrual.total ? snapshot.accrual.status.pending : null;
  const prepaid = snapshot?.prepaid.total ? snapshot.prepaid.status.pending : null;
  return [
    {
      id: 'accrual', title: 'Monitoring Accrual', href: '/monitoring-accrual',
      description: 'Periksa accrual dengan saldo tersisa di atas 50% dari dasar perhitungan.',
      count: accrual,
    },
    {
      id: 'prepaid', title: 'Monitoring Prepaid', href: '/monitoring-prepaid',
      description: 'Periksa prepaid yang memiliki periode belum diamortisasi.',
      count: prepaid,
    },
    {
      id: 'material', title: 'Laporan Material', href: '/laporan-material',
      description: 'Tinjau selisih material per plant dari impor terbaru.',
      count: null,
    },
  ] as const;
}
