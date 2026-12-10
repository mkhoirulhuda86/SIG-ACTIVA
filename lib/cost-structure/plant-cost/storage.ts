import { unpackSnapshot } from './snapshot';
import { prisma } from '@/lib/prisma';
import { buildReport, type PlantFilters } from './report';

export async function readPlantReport(filters: PlantFilters) {
  const records = await prisma.costPlantClosing.findMany({
    where: { period: { gte: filters.from, lte: filters.to } },
    orderBy: { period: 'asc' },
    select: { period: true, source: true, sheet: true, publishedAt: true,
      lines: { select: { plant: true, plantName: true, account: true, accountName: true, costType: true, costGroup: true, amountIdr: true } } },
  });
  return buildReport({
    periods: records.map(({period, source, sheet, publishedAt}) => ({period, source, sheet, publishedAt: publishedAt.toISOString()})),
    lines: records.flatMap(({period, lines}) => lines.map(({amountIdr, costType, costGroup, ...line}) => ({...line, period, costType:costType??undefined, group:costGroup??undefined, cents: amountIdr.mul(100).toNumber()}))),
  }, filters);
}
export async function readGhopoSnapshots(filters: PlantFilters) {
  const records = await prisma.costPlantClosing.findMany({
    where:{period:{gte:filters.from,lte:filters.to}},
    orderBy:{period:'asc'}, select:{period:true,ghopoSheet:true},
  });
  return records.map(({period,ghopoSheet})=>({period,snapshot:ghopoSheet?unpackSnapshot(ghopoSheet):null}));
}