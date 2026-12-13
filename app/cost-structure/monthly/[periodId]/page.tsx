import { redirect } from 'next/navigation';
export default async function LegacyMonthlyDetail({params}:{params:Promise<{periodId:string}>}) {
  const {periodId}=await params;
  redirect(/^\d{1,10}$/.test(periodId)?`/cost-structure/upload?view=period&periodId=${periodId}`:'/cost-structure/upload');
}
