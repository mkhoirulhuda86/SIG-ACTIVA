import { buildReport, type PlantDataset, type PlantFilters } from './report';

export const isPlantDemo = () => process.env.VERCEL_ENV === 'preview' ||
  (process.env.NODE_ENV !== 'production' && process.env.PLANT_COST_DEMO === '1');
export const demoPeriods = Array.from({length:11}, (_,i) => '2026-'+String(i+1).padStart(2,'0'));
const plants = [
  ['7301','Gresik'],['7302','Tuban 1'],['7303','Tuban 2'],['7304','Tuban 3'],
  ['7305','Tuban 4'],['7403','Tuban Packer'],['7405','Ciwandan'],
] as const;
const accounts = [
  ['61110002','Beban batu kapur'],['62110004','Batu bara Medium'],['62110005','Batu bara Low Calory'],
  ['62210001','Pemakaian listrik'],['62210004','WHRG'],['65320002','Castables'],
] as const;

export function plantDemoReport(filters: PlantFilters) {
  const data: PlantDataset = {
    periods: demoPeriods.map(period=>({period,source:'Data simulasi',sheet:'Contoh GHOPO',publishedAt:period+'-28T00:00:00Z'})),
    lines: demoPeriods.flatMap((period,m)=>plants.flatMap(([plant,plantName],p)=>accounts.map(([account,accountName],a)=>({
      period,plant,plantName,account,accountName,
      cents: (a===5 && (m+p)%7===0?-1:1) * Math.round(((p+2)*(a+1)*170_000_000 + ((m*13+p*7+a*11)%19)*140_000_000)*(1+m/100))*100,
    })))),
  };
  return buildReport(data,filters);
}