export type Fiscal = { year: string; period: string };
export type RunSource = "scheduled" | "manual";
export type Outcome = "complete" | "no-orders" | "exception" | "uncertain";
export type OrderException = { order: string; reasons: string[] };
export type CompanyReport = {
  company: string; outcome: Outcome; selected: number; exceptions: number;
  orderExceptions?: OrderException[];
};

export function exceptionDetails(report: CompanyReport) {
  const byOrder = new Map<string, Set<string>>();
  for (const item of report.orderExceptions ?? []) {
    if (!/^[0-9]{1,12}$/.test(item.order)) continue;
    // Keep the SAP display form while deduping equivalent padded/unpadded order numbers.
    const key = item.order.replace(/^0+(?=[0-9])/, "");
    if (!byOrder.has(key)) byOrder.set(key, new Set());
    for (const reason of item.reasons) {
      const text = reason.trim();
      if (text) byOrder.get(key)!.add(text);
    }
  }
  const canonical = new Map<string, string>();
  for (const item of report.orderExceptions ?? []) {
    if (!/^[0-9]{1,12}$/.test(item.order)) continue;
    const key = item.order.replace(/^0+(?=[0-9])/, "");
    if (item.order.length > (canonical.get(key)?.length ?? 0)) canonical.set(key, item.order);
  }
  const orders = [...byOrder].map(([key, reasons]) => ({ order: canonical.get(key)!, reasons: [...reasons] }));
  return { orders, unidentified: Math.max(0, report.exceptions - orders.length) };
}
export type PreviewReport = { id: string; source: RunSource; fiscal: Fiscal; companies: CompanyReport[] };

export function fiscalDefault(now: Date): Fiscal {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Jakarta", year: "numeric", month: "numeric",
  }).formatToParts(now);
  return {
    year: parts.find((part) => part.type === "year")!.value,
    period: parts.find((part) => part.type === "month")!.value,
  };
}

export function isValidFiscal({ year, period }: Fiscal) {
  return /^20\d{2}$/.test(year) && /^(?:[1-9]|1[0-6])$/.test(period);
}

// A scheduler must use the company work calendar, not assume every Monday–Friday is a working day.
export function dailyRequest(now: Date, calendar: Readonly<Record<string, boolean>>) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value;
  const date = [get("year"), get("month"), get("day")].join("-");
  return calendar[date] === true ? { date, idempotencyKey: "settlement:daily:" + date, fiscal: fiscalDefault(now) } : null;
}

export function previewReport(source: RunSource, fiscal: Fiscal, sample: CompanyReport[], id: string): PreviewReport {
  if (!isValidFiscal(fiscal)) throw new Error("Invalid settlement period");
  if (!sample.length || new Set(sample.map(({ company }) => company)).size !== sample.length) {
    throw new Error("Company scope is empty or duplicated");
  }
  return { id, source, fiscal: { ...fiscal }, companies: sample.map((item) => ({ ...item, ...(item.orderExceptions ? { orderExceptions: item.orderExceptions.map(({ order, reasons }) => ({ order, reasons: [...reasons] })) } : {}) })) };
}
