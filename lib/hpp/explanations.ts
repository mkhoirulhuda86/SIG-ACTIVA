export type HppExplanation = { fiscalPeriod: number; explanation: string; currentRevision: number; previousRevision: number | null; revision: number };
export type PeriodRevision = { period: number; revision: number };
export function monthRevision(periods: PeriodRevision[], period: number): number | null {
  return periods.find(p => p.period === period)?.revision ?? null;
}
export function needsReview(note: HppExplanation, periods: PeriodRevision[]): boolean {
  return monthRevision(periods, note.fiscalPeriod) !== note.currentRevision ||
    monthRevision(periods, note.fiscalPeriod - 1) !== note.previousRevision;
}
export function validScope(year: unknown, code: unknown, plant: unknown) {
  return Number.isInteger(year) && Number(year) >= 2000 && Number(year) <= 2100 &&
    typeof code === 'string' && code.trim() === code && code.length > 0 && code.length <= 80 &&
    typeof plant === 'string' && plant.trim() === plant && plant.length > 0 && plant.length <= 40;
}
