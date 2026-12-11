import test from "node:test";
import assert from "node:assert/strict";
import { pilotDatabaseMatches, STAGING_SUPABASE_REF } from "./pilot-db.ts";
test("remote pilot only admits dedicated staging database, direct or pooled", () => {
  assert.equal(pilotDatabaseMatches("postgres://dummy:dummy@db." + STAGING_SUPABASE_REF + ".supabase.co/db", true), true);
  assert.equal(pilotDatabaseMatches("postgres://postgres." + STAGING_SUPABASE_REF + ":dummy@aws-1-ap-southeast-1.pooler.supabase.com/db", true), true);
  for (const bad of [undefined,"postgres://dummy:dummy@db.production.supabase.co/db",
    "postgres://postgres.production:dummy@aws-1-ap-southeast-1.pooler.supabase.com/db","postgres://a:b@localhost/db"]) {
    assert.equal(pilotDatabaseMatches(bad,true), false);
  }
});
test("local pilot refuses remote databases", () => {
  assert.equal(pilotDatabaseMatches("postgres://a:b@127.0.0.1/db",false),true);
  assert.equal(pilotDatabaseMatches("postgres://a:b@db." + STAGING_SUPABASE_REF + ".supabase.co/db",false),false);
});