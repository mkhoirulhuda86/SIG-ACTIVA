export type SettlementTestRequest = { mode: "TEST_RUN"; company: "7000" | "2000"; year: number; period: number };
type ResultStatus = "NO_ORDERS" | "TEST_PASSED" | "TEST_EXCEPTION" | "TEST_UNVERIFIED" | "HELD";

const states: ReadonlySet<unknown> = new Set<ResultStatus>(["NO_ORDERS", "TEST_PASSED", "TEST_EXCEPTION", "TEST_UNVERIFIED", "HELD"]);
export function settlementTestSummary(request: SettlementTestRequest, raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Invalid Settlement result");
  const r = raw as Record<string, unknown>;
  if (request.mode !== "TEST_RUN" || !["7000", "2000"].includes(request.company) ||
      !Number.isInteger(request.year) || request.year < 2000 || request.year > 2099 ||
      !Number.isInteger(request.period) || request.period < 1 || request.period > 16 ||
      r.mode !== "TEST_RUN" || r.company !== request.company || r.year !== request.year || r.period !== request.period) {
    throw new Error("Settlement scope mismatch");
  }
  if (!states.has(r.status) || (r.orders !== null &&
      (typeof r.orders !== "number" || !Number.isSafeInteger(r.orders) || r.orders < 0))) {
    throw new Error("Invalid Settlement status or order count");
  }
  if ((r.status === "NO_ORDERS" && r.orders !== 0) ||
      (["TEST_PASSED", "TEST_EXCEPTION"].includes(String(r.status)) &&
        (typeof r.orders !== "number" || r.orders <= 0))) {
    throw new Error("Incomplete Settlement result");
  }
  const reason = typeof r.reason === "string" && /^[A-Z][A-Z0-9_]{0,79}$/.test(r.reason) ? r.reason : undefined;
  // Raw SAP evidence, file paths, user details, and unverified per-order results never enter this summary.
  return { company: request.company, year: request.year, period: request.period,
    status: r.status as ResultStatus, orders: r.orders, reason, posted: false as const };
}