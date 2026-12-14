import Link from 'next/link';
import { ArrowRight, BarChart2, Clock3, CreditCard, Package, type LucideIcon } from 'lucide-react';
import { formatIdrBillions } from '@/components/cost-fluctuation/analysis/formatting';
import { Button } from '../ui/button';
import { Card, CardContent, CardHeader } from '../ui/card';

const countLabel = new Intl.NumberFormat('id-ID');
const volumeLabel = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
const percentLabel = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1, signDisplay: 'exceptZero' });
// SIG dashboard palette before the workspace reshuffle (4471f79, app/page.tsx).
const accents = {
  accrual: { badge: 'bg-blue-100 text-blue-800 [.dark_&]:bg-blue-950 [.dark_&]:text-blue-200', bar: 'bg-[#dc2626] [.dark_&]:bg-red-400' },
  prepaid: { badge: 'bg-teal-100 text-teal-800 [.dark_&]:bg-teal-950 [.dark_&]:text-teal-200', bar: 'bg-[#059669] [.dark_&]:bg-emerald-400' },
  fluktuasi: { badge: 'bg-violet-100 text-violet-800 [.dark_&]:bg-violet-950 [.dark_&]:text-violet-200' },
  material: { badge: 'bg-indigo-100 text-indigo-800 [.dark_&]:bg-indigo-950 [.dark_&]:text-indigo-200' },
} as const;
const signedAmountBars = { negative: 'bg-[#dc2626] [.dark_&]:bg-red-400', positive: 'bg-[#059669] [.dark_&]:bg-emerald-400', zero: 'bg-muted-foreground' } as const;
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

type AmountRow = { label: string; value: number };
type ReviewItem = {
  key: string;
  label: string;
  count: number | null;
  href: string | null;
  description?: string;
};
type Review = {
  period: { month: number; year: number; label: string };
  items: ReviewItem[];
};

export type DashboardWorkspaceSnapshot = {
  accrual: {
    total: number;
    financial: { total: number; realized: number; remaining: number };
    topByKlasifikasi: AmountRow[];
    review?: Review;
  };
  prepaid: {
    total: number;
    financial: { total: number; remaining: number; amortizedByScheduleOrInput?: number | null };
    topByKlasifikasi: AmountRow[];
    review?: Review;
  };
  material: {
    summary: Array<{ label: string; value: number; countSelisih: number; countClear: number }>;
    total: number;
  };
  fluktuasi: {
    total: number;
    netAmount: number;
    momChange: number;
    momPct: number;
    topByKlasifikasi: AmountRow[];
    last6Periodes: Array<{ periode: string; value: number }>;
  };
};

function rupiah(value: number, signed = false) {
  return formatIdrBillions(Number.isFinite(value) ? value.toLocaleString('en-US', {
    useGrouping: false,
    maximumFractionDigits: 6,
  }) : null, signed);
}

function periodLabel(period: string) {
  const match = /^(\d{4})\.(0?[1-9]|1[0-2])$/.exec(period);
  return match ? months[Number(match[2]) - 1] + ' ' + match[1] : period;
}

function SectionHeading({ id, title, description, href, icon: Icon, tone }: {
  id: string; title: string; description: string; href: string; icon: LucideIcon; tone: keyof typeof accents;
}) {
  return (
    <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0 p-4 sm:p-5">
      <div className="flex min-w-0 items-start gap-3">
        <span aria-hidden="true" className={'grid size-9 shrink-0 place-items-center rounded-lg ' + accents[tone].badge}>
          <Icon className="size-5" />
        </span>
        <div className="min-w-0 space-y-1">
          <h3 id={id} className="text-base font-semibold sm:text-lg">{title}</h3>
          <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>
        </div>
      </div>
      <Button asChild variant="outline" className="min-h-11 self-start">
        <Link href={href} prefetch={false} aria-label={'Buka modul ' + title}>
          Buka modul <ArrowRight aria-hidden="true" />
        </Link>
      </Button>
    </CardHeader>
  );
}

function Metrics({ items }: { items: Array<{ title: string; value: string; description?: string }> }) {
  return (
    <dl className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
      {items.map(({ title, value, description }) => (
        <div key={title} className="min-w-0 rounded-lg border bg-muted/25 p-3">
          <dt className="text-sm font-medium text-muted-foreground">{title}</dt>
          <dd className="mt-1 break-words text-lg font-semibold tabular-nums">{value}</dd>
          {description && <dd className="mt-1 text-xs leading-relaxed text-muted-foreground">{description}</dd>}
        </div>
      ))}
    </dl>
  );
}

type KnownReviewItem = ReviewItem & { count: number };

function ReviewList({ id, periodLabel, items, allowLinks }: {
  id: string; periodLabel: string; items: KnownReviewItem[]; allowLinks: boolean;
}) {
  return (
    <div className="min-w-0 space-y-3" aria-labelledby={id}>
      <div>
        <h4 id={id} className="text-sm font-semibold">Perlu diperiksa</h4>
        <p className="text-sm text-muted-foreground">Periode {periodLabel}</p>
      </div>
      <ul className="divide-y rounded-lg border">
        {items.map(({ key, label, count, href, description }) => (
          <li key={key} className="flex flex-wrap items-start justify-between gap-3 p-3">
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-medium">{label}</p>
              <p className={'text-sm font-semibold tabular-nums ' + (
                count > 0 ? 'text-amber-800 [.dark_&]:text-amber-200' : 'text-emerald-800 [.dark_&]:text-emerald-200'
              )}>{countLabel.format(count) + ' item'}</p>
              {description && <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>}
            </div>
            {allowLinks && count > 0 && href && (
              <Button asChild variant="outline" className="min-h-11">
                <Link href={href} prefetch={false} aria-label={'Periksa ' + label}>
                  Periksa <ArrowRight aria-hidden="true" />
                </Link>
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function AmountBars({ id, title, description, rows, tone, chronological = false }: {
  id: string; title: string; description: string; rows: AmountRow[]; tone: 'accrual' | 'prepaid' | 'fluktuasi'; chronological?: boolean;
}) {
  const maxAbsolute = Math.max(1, ...rows.map(row => Math.abs(row.value)));
  // Every bar has its numeric text alongside it; its signed direction is also visible.
  const hasNegative = rows.some(row => row.value < 0);
  const hasPositive = rows.some(row => row.value > 0);
  const axis = hasNegative && hasPositive ? 50 : hasNegative ? 100 : 0;
  return (
    <figure className="min-w-0 space-y-3" aria-labelledby={id}>
      <figcaption>
        <h4 id={id} className="text-sm font-semibold">{title}</h4>
        <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>
      </figcaption>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Belum ada rincian untuk grafik ini.</p>
      ) : (
        <ol className="space-y-3">
          {rows.map((row, index) => {
            const width = Math.abs(row.value) / maxAbsolute * (axis === 50 ? 50 : 100);
            const recent = chronological && index === rows.length - 1;
            const bar = tone === 'fluktuasi'
              ? signedAmountBars[row.value < 0 ? 'negative' : row.value > 0 ? 'positive' : 'zero']
              : accents[tone].bar;
            return (
              <li key={row.label} className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm">
                  <span className={'min-w-0 break-words ' + (recent ? 'font-semibold' : 'font-medium')}>
                    {row.label}
                  </span>
                  <span className="shrink-0 font-medium tabular-nums">{rupiah(row.value, tone === 'fluktuasi' || hasNegative)}</span>
                </div>
                <div className="relative h-2 rounded-full bg-muted" aria-hidden="true">
                  {axis === 50 && <div className="absolute inset-y-0 w-px bg-muted-foreground/50" style={{ left: '50%' }} />}
                  <div
                    className={'absolute inset-y-0 rounded-full ' + bar}
                    style={{ left: (row.value < 0 ? axis - width : axis) + '%', width: width + '%' }}
                  />
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </figure>
  );
}

function OperationsSection({ kind, metrics, review, rows, allowReviewLinks }: {
  kind: 'accrual' | 'prepaid';
  metrics: Array<{ title: string; value: string; description?: string }>;
  review?: Review;
  rows: AmountRow[];
  allowReviewLinks: boolean;
}) {
  const isAccrual = kind === 'accrual';
  const id = 'dashboard-' + kind;
  const verifiedItems = review?.items.filter((item): item is KnownReviewItem => item.count !== null && Number.isFinite(item.count)) ?? [];
  const showReview = review !== undefined && verifiedItems.length > 0;
  return (
    <section aria-labelledby={id}>
      <Card>
        <SectionHeading
          id={id}
          title={isAccrual ? 'Monitoring Accrual' : 'Monitoring Prepaid'}
          description={isAccrual ? 'Saldo, realisasi, dan tindak lanjut berdasarkan data.' : 'Saldo dan amortisasi sesuai jadwal atau input.'}
          href={isAccrual ? '/monitoring-accrual' : '/monitoring-prepaid'}
          icon={isAccrual ? Clock3 : CreditCard}
          tone={kind}
        />
        <CardContent className="space-y-5 px-4 pb-5 sm:px-5">
          <Metrics items={metrics} />
          <div className={showReview ? 'grid gap-5 lg:grid-cols-2' : 'min-w-0'}>
            {showReview && <ReviewList id={id + '-review'} periodLabel={review.period.label} items={verifiedItems} allowLinks={allowReviewLinks} />}
            <AmountBars
              id={id + '-bars'}
              title={isAccrual ? '5 klasifikasi saldo accrual terbesar' : '5 klasifikasi nilai awal prepaid terbesar'}
              description="Ringkasan seluruh data modul, bukan hanya item yang perlu diperiksa."
              rows={rows}
              tone={kind}
            />
          </div>
        </CardContent>
      </Card>
    </section>
  );
}

function FluktuasiSection({ data }: { data: DashboardWorkspaceSnapshot['fluktuasi'] }) {
  const periods = data.last6Periodes;
  const hasComparison = periods.length >= 2;
  const previous = hasComparison ? periods[periods.length - 2] : undefined;
  const latest = periods.at(-1);
  const comparisonText = previous && latest ? periodLabel(latest.periode) + ' terhadap ' + periodLabel(previous.periode) : 'Belum ada dua periode tersimpan.';
  return (
    <section aria-labelledby="dashboard-fluktuasi">
      <Card>
        <SectionHeading
          id="dashboard-fluktuasi"
          title="Fluktuasi OI/EXP"
          description="Ringkasan pendapatan dan beban lain-lain dari akun-periode yang tersimpan."
          href="/dashboard-resume-fluktuasi"
          icon={BarChart2}
          tone="fluktuasi"
        />
        <CardContent className="space-y-5 px-4 pb-5 sm:px-5">
          <Metrics items={[
            { title: 'Akun-periode tersimpan', value: countLabel.format(data.total) + ' catatan' },
            { title: 'Nilai bersih seluruh periode', value: rupiah(data.netAmount) },
            ...(hasComparison && Number.isFinite(data.momChange)
              ? [{ title: 'Perubahan dari periode sebelumnya', value: rupiah(data.momChange, true), description: comparisonText }]
              : []),
            ...(previous && previous.value !== 0 && Number.isFinite(data.momPct)
              ? [{ title: 'Persentase perubahan', value: percentLabel.format(data.momPct) + '%' }]
              : []),
          ]} />
          <div className="grid gap-5 lg:grid-cols-2">
            <AmountBars
              id="dashboard-fluktuasi-trend"
              title="Nilai bersih OI/EXP: hingga 6 periode tersimpan terakhir"
              description="Jumlah nilai bertanda (+/−) dari akun OI/EXP per periode di modul Fluktuasi OI/EXP. Positif (+) hijau, negatif (−) merah. Periode tanpa data tidak ditampilkan."
              rows={periods.map(row => ({ label: periodLabel(row.periode), value: row.value }))}
              tone="fluktuasi"
              chronological
            />
            <AmountBars
              id="dashboard-fluktuasi-classes"
              title="5 klasifikasi OI/EXP dengan nilai absolut terbesar"
              description="Nilai bersih per klasifikasi dari seluruh periode tersimpan. Positif (+) hijau, negatif (−) merah."
              rows={data.topByKlasifikasi}
              tone="fluktuasi"
            />
          </div>
        </CardContent>
      </Card>
    </section>
  );
}

function MaterialSection({ data }: { data: DashboardWorkspaceSnapshot['material'] }) {
  return (
    <section aria-labelledby="dashboard-material">
      <Card>
        <SectionHeading id="dashboard-material" title="Laporan Material" description={countLabel.format(data.total) + ' baris material dari impor terbaru.'} href="/laporan-material" icon={Package} tone="material" />
        <CardContent className="space-y-4 px-4 pb-5 sm:px-5">
          <h4 className="text-sm font-semibold">5 lokasi dengan volume selisih terbesar</h4>
          {data.summary.length === 0 && <p className="text-sm text-muted-foreground">Belum ada rincian lokasi.</p>}
          <ul className="space-y-3">
            {data.summary.map(({ label, value, countSelisih, countClear }) => {
              const total = countSelisih + countClear;
              return (
                <li key={label} className="space-y-1.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
                    <span className="font-medium">{label}</span>
                    <span className="tabular-nums text-muted-foreground">Ada selisih: {countLabel.format(countSelisih)} · Tanpa selisih: {countLabel.format(countClear)}</span>
                  </div>
                  <div className="flex h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                    <div className="h-full bg-[#dc2626] [.dark_&]:bg-red-400" style={{ width: (total ? countSelisih / total * 100 : 0) + '%' }} />
                    <div className="h-full bg-[#059669] [.dark_&]:bg-emerald-400" style={{ width: (total ? countClear / total * 100 : 0) + '%' }} />
                  </div>
                  <p className="text-xs text-muted-foreground">Total volume selisih: {volumeLabel.format(value)} (satuan sumber)</p>
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>
    </section>
  );
}

export function DashboardSections({ snapshot, allowReviewLinks }: { snapshot: DashboardWorkspaceSnapshot; allowReviewLinks: boolean }) {
  const { accrual, prepaid, fluktuasi, material } = snapshot;
  return (
    <>
      <OperationsSection
        kind="accrual"
        allowReviewLinks={allowReviewLinks}
        review={accrual.review}
        rows={accrual.topByKlasifikasi}
        metrics={[
          { title: 'Total accrual', value: rupiah(accrual.financial.total) },
          { title: 'Total realisasi', value: rupiah(accrual.financial.realized) },
          { title: 'Saldo accrual', value: rupiah(accrual.financial.remaining) },
          { title: 'Jumlah accrual', value: countLabel.format(accrual.total) + ' item' },
        ]}
      />
      <OperationsSection
        kind="prepaid"
        allowReviewLinks={allowReviewLinks}
        review={prepaid.review}
        rows={prepaid.topByKlasifikasi}
        metrics={[
          { title: 'Nilai awal prepaid', value: rupiah(prepaid.financial.total) },
          { title: 'Saldo prepaid tercatat', value: rupiah(prepaid.financial.remaining) },
          ...(prepaid.financial.amortizedByScheduleOrInput != null && Number.isFinite(prepaid.financial.amortizedByScheduleOrInput)
            ? [{ title: 'Amortisasi sesuai jadwal/input', value: rupiah(prepaid.financial.amortizedByScheduleOrInput) }]
            : []),
          { title: 'Jumlah prepaid', value: countLabel.format(prepaid.total) + ' item' },
        ]}
      />
      <FluktuasiSection data={fluktuasi} />
      <MaterialSection data={material} />
    </>
  );
}
