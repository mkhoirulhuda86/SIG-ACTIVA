import test from "node:test";
import assert from "node:assert/strict";
import { settlementTestSummary } from "./agent-result.ts";

const scope = {mode:"TEST_RUN",company:"7000",year:2026,period:12};
test("accepts large test results but emits no file paths, evidence or posted count", () => {
  const raw = {...scope,status:"TEST_PASSED",orders:2500,artifacts:["secret.private.json"],posted:2500};
  assert.deepEqual(settlementTestSummary(scope,raw), {
    company:"7000",year:2026,period:12,status:"TEST_PASSED",orders:2500,reason:undefined,posted:false,
  });
});
test("rejects a different scope, Actual Run mode, or inconsistent no-data", () => {
  const base = {...scope,status:"TEST_PASSED",orders:5};
  for (const bad of [{company:"2000"},{period:11},{mode:"ACTUAL"},{status:"POSTED"},{status:"NO_ORDERS"},{orders:0}]) {
    assert.throws(() => settlementTestSummary(scope,{...base,...bad}));
  }
});
test("preserves unverified as distinct from no orders and caps report reason format", () => {
  assert.equal(settlementTestSummary(scope,{...scope,status:"NO_ORDERS",orders:0}).status,"NO_ORDERS");
  assert.equal(settlementTestSummary(scope,{...scope,status:"TEST_UNVERIFIED",orders:5,reason:"KO8G_TEST_OUTCOME_UNVERIFIED"}).reason,
    "KO8G_TEST_OUTCOME_UNVERIFIED");
  assert.equal(settlementTestSummary(scope,{...scope,status:"HELD",orders:null,reason:"C:\\private\\data.txt"}).reason,undefined);
});