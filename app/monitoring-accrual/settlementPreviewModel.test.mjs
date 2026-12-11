import test from "node:test";
import assert from "node:assert/strict";
import { dailyRequest, exceptionDetails, fiscalDefault, isValidFiscal, previewReport } from "./settlementPreviewModel.ts";

test("period defaults from Jakarta month, not UTC", () => {
  assert.deepEqual(fiscalDefault(new Date("2026-11-30T17:00:00Z")), {year:"2026",period:"12"});
});
test("only the approved calendar can admit daily work across month boundaries", () => {
  const cal = {"2026-12-01":true,"2026-12-25":false,"2026-12-31":true};
  assert.equal(dailyRequest(new Date("2026-11-30T17:00:00Z"), cal).idempotencyKey, "settlement:daily:2026-12-01");
  assert.equal(dailyRequest(new Date("2026-12-01T07:00:00Z"), cal).idempotencyKey, "settlement:daily:2026-12-01");
  assert.equal(dailyRequest(new Date("2026-12-25T05:00:00Z"), cal), null);
  assert.equal(dailyRequest(new Date("2026-12-26T05:00:00Z"), cal), null);
  assert.equal(dailyRequest(new Date("2026-12-31T05:00:00Z"), cal).fiscal.period, "12");
});
test("manual fiscal scope includes special periods but rejects invalid input", () => {
  assert.equal(isValidFiscal({year:"2026",period:"16"}), true);
  for (const period of ["","0","17","1e1"," 12"]) assert.equal(isValidFiscal({year:"2026",period}), false);
});
test("reports preserve each company's exceptions and distinguish them from empty scopes", () => {
  const rows = [{company:"7000",outcome:"no-orders",selected:0,exceptions:0},{company:"2000",outcome:"exception",selected:4,exceptions:1}];
  const r = previewReport("manual", {year:"2026",period:"11"}, rows, "demo");
  assert.deepEqual(r.companies, rows);
  assert.throws(() => previewReport("manual", {year:"2026",period:"11"}, [rows[0],rows[0]], "demo"));
});

test("returns exact order strings, dedupes, and does not invent missing IDs", () => {
  assert.deepEqual(exceptionDetails({company:"2000",outcome:"exception",selected:4,exceptions:3,orderExceptions:[
    {order:"000000000123",reasons:["A"]},{order:"123",reasons:["A","B"]},
    {order:"<unknown>",reasons:["Do not guess"]}
  ]}), {orders:[{order:"000000000123",reasons:["A","B"]}], unidentified:2});
  assert.deepEqual(exceptionDetails({company:"7000",outcome:"exception",selected:7,exceptions:2}), {orders:[],unidentified:2});
  assert.deepEqual(exceptionDetails({company:"7000",outcome:"complete",selected:7,exceptions:0}), {orders:[],unidentified:0});
});
