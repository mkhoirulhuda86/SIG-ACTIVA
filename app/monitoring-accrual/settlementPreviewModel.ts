export type Company = "7000" | "2000";
export type CompanyChoice = Company | "7000-2000";
export type Range = { first: string; last: string };
export type Review = "clean" | "exception" | "unverified" | "unreconciled";

export function companySequence(choice: CompanyChoice): Company[] {
  return choice === "7000-2000" ? ["7000", "2000"] : [choice];
}

export function fiscalDefault(now: Date) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Jakarta", year: "numeric", month: "numeric",
  }).formatToParts(now);
  return {
    year: parts.find((part) => part.type === "year")!.value,
    period: parts.find((part) => part.type === "month")!.value,
  };
}

export function rangeValid({ first, last }: Range) {
  const pattern = /^PM(0[1-9]|1[0-9])$/;
  return pattern.test(first) && pattern.test(last) && first <= last;
}

export function canPreviewProduction(review: Review, orders: number) {
  return review === "clean" && Number.isSafeInteger(orders) && orders > 0;
}
