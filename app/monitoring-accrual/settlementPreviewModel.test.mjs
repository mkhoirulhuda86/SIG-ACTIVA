import test from "node:test";
import assert from "node:assert/strict";
import { companySequence, fiscalDefault, rangeValid, canPreviewProduction } from "./settlementPreviewModel.ts";

test("preserves independent 7000/2000 choices and order", () => {
  assert.deepEqual(companySequence("7000"), ["7000"]);
  assert.deepEqual(companySequence("2000"), ["2000"]);
  assert.deepEqual(companySequence("7000-2000"), ["7000", "2000"]);
});
test("period default follows Jakarta month at UTC rollover", () => {
  assert.deepEqual(fiscalDefault(new Date("2026-11-30T17:00:00Z")), {year:"2026", period:"12"});
});
test("validates exact PM bounds and ordering", () => {
  assert.equal(rangeValid({first:"PM01", last:"PM19"}),true);
  for (const range of [{first:"PM03",last:"PM02"},{first:"PM00",last:"PM02"},{first:"PM01", last:"PM20"},{first:"PM01x",last:"PM02"}]) {
    assert.equal(rangeValid(range), false);
  }
});
test("blocks Production Run preview on exceptions, uncertain SAP, missing history or zero orders", () => {
  assert.equal(canPreviewProduction("clean",7),true);
  for (const status of ["exception","unverified","unreconciled"]) assert.equal(canPreviewProduction(status,7),false);
  for (const size of [0,-1,1.1,Infinity]) assert.equal(canPreviewProduction("clean",size),false);
});
