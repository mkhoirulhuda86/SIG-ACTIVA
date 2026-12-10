import { buildReport, type PlantDataset, type PlantFilters } from './report';
import { readPlantGrid } from './workbook';
import type { Snapshot } from './snapshot';

export const isPlantDemo = () => process.env.VERCEL_ENV === 'preview' ||
  (process.env.NODE_ENV !== 'production' && process.env.PLANT_COST_DEMO === '1');
export const demoPeriods = [...Array.from({length:11}, (_,i) => '2026-'+String(i+1).padStart(2,'0')),'2025-11'];
const plants = [
  ['7301','Gresik'],['7302','Tuban 1'],['7303','Tuban 2'],['7304','Tuban 3'],
  ['7305','Tuban 4'],['7308','Cigading'],['7401','Gresik Packer'],['7403','Tuban Packer'],
  ['7405','PP Ciwandan'],['7406','PP Cel. Bawang'],['7408','PP Banyuwangi'],
  ['7412','PP Pontianak'],['7415','Cigading Packer'],['7608','GP Pel Gresik'],
  ['7609','PP Tj. Priok'],['7611','DC Ciwandan'],['7642','VP Pelsus Tuban'],
] as const;
const sections = [
  ['VAR','Bahan Baku & Penolong', [['61110002','Beban batu kapur'],['61130007','Pemakaian gypsum']]],
  ['','Bahan Bakar', [['62110004','Batu bara Medium'],['62110005','Batu bara Low Calory']]],
  ['','Listrik', [['62210001','Pemakaian listrik'],['62210004','WHRG']]],
  ['FIXED','Tenaga Kerja',[['63110001','Gaji'],['63150001','Lembur pegawai']]],
  ['','Pemeliharaan',[['65320002','Castables'],['65330001','Suku cadang mesin']]],
  ['','Depresiasi, Penyusutan & Amortisasi',[['66220001','Penyusutan mesin']]],
] as const;

function demoSnapshot(period: string): Snapshot {
  const m=demoPeriods.indexOf(period), grid:Snapshot['grid']=[
    ['RINCIAN HPP (Rp Juta) - '+period+' | SIMULASI'],
    [], ['ACCOUNT','KETERANGAN','Line Plant',...plants.slice(1).map(()=>null),'Total'],
    [null,null,...plants.map(([code,name])=>name+'\n'+code)],
  ];
  const total=plants.map(()=>0);
  for(const [s,[type,name,accounts]] of sections.entries()) {
    if(type) grid.push([type]);
    grid.push([name]);
    const subtotal=plants.map(()=>0);
    for(const [a,[gl,label]] of accounts.entries()) {
      const values=plants.map((_,p)=>((p===0&&s===4&&m%4===0)?-1:1)*Math.round(((p+2)*(s+2-a)*160+((m*13+p*7+a*11+s)%19)*115)*(1+m/100)));
      values.forEach((v,p)=>{subtotal[p]+=v;total[p]+=v;});
      grid.push([gl,label,...values,values.reduce((x,y)=>x+y,0)]);
    }
    grid.push(['TOTAL',null,...subtotal,subtotal.reduce((x,y)=>x+y,0)]);
  }
  grid.push(['Total Harga Pokok Penjualan',null,...total,total.reduce((x,y)=>x+y,0)]);
  return {grid,header:2,glColumn:0,nameColumn:1,merges:[[3,3,3,plants.length+2]]};
}
export function demoSnapshots(from:string,to:string) {
  return demoPeriods.filter(period=>period>=from&&period<=to).map(period=>({period,snapshot:demoSnapshot(period)}));
}
export function plantDemoReport(filters: PlantFilters) {
  const sources=demoSnapshots(filters.from,filters.to);
  const data: PlantDataset = {
    periods: sources.map(({period})=>({period,source:'Data simulasi',sheet:'Contoh GHOPO',publishedAt:period+'-28T00:00:00Z'})),
    lines: sources.flatMap(({period,snapshot})=>readPlantGrid(snapshot.grid).rows.map(row=>({...row,period}))),
  };
  return buildReport(data,filters);
}