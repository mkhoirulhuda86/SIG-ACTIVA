import Link from 'next/link';
import { ArrowRight, Clock3, CreditCard, FileSearch } from 'lucide-react';
import { Button } from '@/app/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/app/components/ui/card';
import { dashboardPriorities, type DashboardPriorityInput } from './work-priority-model';

const countLabel = new Intl.NumberFormat('id-ID');
const icons = { accrual: Clock3, prepaid: CreditCard, material: FileSearch };

export function DashboardWorkPriorities({ snapshot }: { snapshot: DashboardPriorityInput | null }) {
  const priorities = dashboardPriorities(snapshot);
  return (
    <section aria-labelledby="dashboard-priorities-title" className="space-y-3">
      <div>
        <h2 id="dashboard-priorities-title" className="text-lg font-semibold">Tindak lanjut</h2>
        <p className="text-sm text-muted-foreground">Buka modul terkait untuk memeriksa rincian. Indikator menggunakan cakupan ringkasan masing-masing modul.</p>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {priorities.map(({ id, title, href, description, count }) => {
          const Icon = icons[id];
          return (
            <Card key={id} className="flex flex-col">
              <CardHeader className="px-4 pb-2 pt-4 sm:px-5">
                <CardTitle className="flex items-start gap-2 text-base">
                  <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-primary" />
                  <span>{title}</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-1 flex-col items-start gap-3 px-4 pb-4 sm:px-5">
                {count !== null && <p className="text-sm font-semibold tabular-nums">{countLabel.format(count)} catatan</p>}
                <p className="text-sm text-muted-foreground">{description}</p>
                <Button asChild variant="outline" className="mt-auto min-h-11 self-stretch sm:self-start">
                  <Link href={href} prefetch={false} aria-label={`Buka ${title}`}>
                    Buka modul <ArrowRight aria-hidden="true" />
                  </Link>
                </Button>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </section>
  );
}
