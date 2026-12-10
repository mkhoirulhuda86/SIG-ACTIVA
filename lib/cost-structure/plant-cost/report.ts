import { unclassified } from './groups';

export type CostLine = { plant: string; plantName: string; account: string; accountName: string; group?: string; costType?: string; cents: number };
export type PlantPeriod = { period: string; source: string; sheet: string; publishedAt: string };
export type PlantDataset = { periods: PlantPeriod[]; lines: (CostLine & { period: string })[] };

export const periodValid = (period: string) => /^20\d\d-(0[1-9]|1[0-2])$/.test(period);
const monthNo = (period: string) => Number(period.slice(0, 4)) * 12 + Number(period.slice(5)) - 1;
export function periodRange(from: string, to: string) {
  if (!periodValid(from) || !periodValid(to)) throw new Error('Periode wajib dalam format YYYY-MM.');
  const first = monthNo(from), last = monthNo(to);
  if (first > last || last - first >= 12) throw new Error('Pilih rentang antara 1 dan 12 bulan.');
  return Array.from({ length: last - first + 1 }, (_, i) => {
    const n = first + i;
    return `${Math.floor(n / 12)}-${String(n % 12 + 1).padStart(2, '0')}`;
  });
}

export function readFilters(params: URLSearchParams) {
  const from = params.get('from') ?? '', to = params.get('to') ?? '';
  const plant = params.get('plant') ?? '', account = params.get('account') ?? '';
  if ((plant && !/^\d{4}$/.test(plant)) || (account && !/^\d{8}$/.test(account))) throw new Error('Filter plant atau akun tidak valid.');
  return { from, to, plant, account, months: periodRange(from, to) };
}

export type PlantFilters = ReturnType<typeof readFilters>;
export function buildReport(data: PlantDataset, filters: PlantFilters) {
  const selected = new Set(filters.months);
  const periods = data.periods.filter(row => selected.has(row.period)).sort((a, b) => a.period.localeCompare(b.period));
  const lines = data.lines.filter(row => selected.has(row.period));
  const plants = new Map<string, string>(), accounts = new Map<string, string>();
  for (const row of lines) { plants.set(row.plant, row.plantName); accounts.set(row.account, row.accountName); }
  const matched = lines.filter(row => (!filters.plant || filters.plant === row.plant) && (!filters.account || filters.account === row.account));
  const detail = new Map<string, Omit<CostLine, 'cents'> & { group: string; costType: string; monthly: Record<string, number>; total: number }>();
  const monthly: Record<string, number> = {};
  const byPlant = new Map<string, { plant: string; plantName: string; monthly: Record<string, number>; total: number }>();
  for (const row of matched) {
    const group=row.group || unclassified, costType=row.costType || '';
    const key = JSON.stringify([row.account,row.plant,costType,group]);
    if (!detail.has(key)) detail.set(key, { plant: row.plant, plantName: row.plantName, account: row.account, accountName: row.accountName, group, costType, monthly: {}, total: 0 });
    if (!byPlant.has(row.plant)) byPlant.set(row.plant, { plant: row.plant, plantName: row.plantName, monthly: {}, total: 0 });
    for (const bin of [detail.get(key)!, byPlant.get(row.plant)!]) {
      bin.monthly[row.period] = (bin.monthly[row.period] ?? 0) + row.cents;
      bin.total += row.cents;
    }
    monthly[row.period] = (monthly[row.period] ?? 0) + row.cents;
  }
  const catalog = (map: Map<string, string>) => [...map].sort(([a], [b]) => a.localeCompare(b)).map(([code, name]) => ({ code, name }));
  const rows = [...detail.values()].sort((a, b) => a.account.localeCompare(b.account) || a.plant.localeCompare(b.plant));
  return {
    months: filters.months, periods, plants: catalog(plants), accounts: catalog(accounts), rows,
    byPlant: [...byPlant.values()].sort((a, b) => b.total - a.total || a.plant.localeCompare(b.plant)),
    monthly, total: Object.values(monthly).reduce((a, b) => a + b, 0),
  };
}
export type PlantReport = ReturnType<typeof buildReport>;

type Detail = PlantReport['rows'][number];
type Bin = { monthly: Record<string,number>; total: number };
type Account = Bin & { account: string; accountName:string; hasActivity:boolean; plants:Detail[] };
type Group = Bin & { key:string; name:string; costType:string; accounts:Map<string,Account> };
export function summarizeGroups(rows: Detail[]) {
  const groups=new Map<string,Group>();
  for (const row of rows) {
    const key=JSON.stringify([row.costType,row.group]);
    if (!groups.has(key)) groups.set(key,{key,name:row.group,costType:row.costType,monthly:{},total:0,accounts:new Map()});
    const group=groups.get(key)!;
    if(!group.accounts.has(row.account)) group.accounts.set(row.account,{account:row.account,accountName:row.accountName,hasActivity:false,plants:[],total:0,monthly:{}});
    const account=group.accounts.get(row.account)!;
    account.plants.push(row);
    account.hasActivity ||= Object.values(row.monthly).some(x=>x!==0);
    for(const bin of [group,account]) {
      bin.total+=row.total;
      for(const [m,value] of Object.entries(row.monthly)) bin.monthly[m]=(bin.monthly[m]??0)+value;
    }
  }
  const sorted=<T extends Bin>(a:T,b:T)=>Math.abs(b.total)-Math.abs(a.total);
  return [...groups.values()].sort(sorted).map(g=>({...g,accounts:[...g.accounts.values()].sort(sorted).map(a=>({...a,plants:a.plants.sort(sorted)}))}));
}
