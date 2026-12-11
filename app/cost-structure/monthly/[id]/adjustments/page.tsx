import Link from 'next/link';
import { notFound } from 'next/navigation';
import AdjustmentWorkspace from './workspace';

export default async function PeriodAdjustmentPage({params}:{params:Promise<{id:string}>}){
  const {id}=await params;
  if(!/^[1-9]\d{0,9}$/.test(id))notFound();
  return <section className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
    <Link href="/cost-structure/monthly" className="text-sm text-primary hover:underline">Kembali ke Cost Structure Bulanan</Link>
    <div><h1 className="text-xl font-semibold">Penyesuaian Cost Structure</h1>
      <p className="mt-1 text-sm text-muted-foreground">Catat koreksi pada kategori dan subgrup. Tidak ada perubahan langsung pada total, data sumber, atau jurnal SAP.</p>
    </div>
    <AdjustmentWorkspace periodId={id}/>
  </section>;
}
