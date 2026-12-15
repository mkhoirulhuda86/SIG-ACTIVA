import pg from 'pg';
import {guardOtaPreviewDatabaseUrl,isOtaPreviewCandidate,otaStageConfigurationCode} from '../lib/desktop-agent/ota-stage-safety.mjs';

if (isOtaPreviewCandidate(process.env)) {
  const failure = (code) => {
    console.error('OTA_PREVIEW_RELEASE_GATE_FAILED', code);
    process.exitCode = 1;
  };
  const configCode = otaStageConfigurationCode(process.env);
  if (configCode) failure(configCode);
  else {
    let client;
    let phase = 'CONNECT';
    const timeout = setTimeout(() => {
      failure(phase);
      process.exit(1);
    }, 6500);
    timeout.unref();
    try {
      const connectionString = guardOtaPreviewDatabaseUrl(process.env);
      client = new pg.Client({connectionString,connectionTimeoutMillis:2500,query_timeout:2200});
      await client.connect();
      phase = 'GUARD_CATALOG';
      const {rows:[probe]} = await client.query(`
SELECT
  (
    (SELECT count(*) = 6
       FROM pg_catalog.pg_class c
       JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'desktop_ota' AND c.relkind = 'r' AND c.relrowsecurity
        AND c.relname IN ('canary_enrollment','canary_health','event','presence','release','target')
        AND NOT pg_catalog.has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
        AND NOT pg_catalog.has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE'))
    AND (SELECT count(*) = 5
           FROM pg_catalog.pg_trigger t
           JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
           JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
           JOIN pg_catalog.pg_proc f ON f.oid = t.tgfoid
           JOIN pg_catalog.pg_namespace fn ON fn.oid = f.pronamespace
          WHERE n.nspname = 'public' AND fn.nspname = 'desktop_ota'
            AND NOT t.tgisinternal AND t.tgenabled IN ('O','A')
            AND (t.tgname::text, c.relname::text) IN (
              ('ota_canary_block_hpp','hpp_sync_jobs'),
              ('ota_canary_block_tb','cost_tb_agent_jobs'),
              ('ota_canary_block_pilot','SettlementPilotJob'),
              ('ota_canary_block_settlement','SettlementActualJob'),
              ('ota_canary_block_sap_login','desktop_agent_sap_login')
            ))
  ) AS guard_ready,
  EXISTS (
    SELECT 1 FROM storage.buckets WHERE id = 'desktop-agent-ota' AND public = false
  ) AS bucket_ready`);
      if (probe?.guard_ready !== true) failure('GUARD_CATALOG');
      else if (probe.bucket_ready !== true) failure('BUCKET_CHECK');
      else console.log('OTA_PREVIEW_STAGE_DB_GUARD_AND_PRIVATE_BUCKET_VERIFIED');
    } catch (error) {
      const code = typeof error?.code === 'string' ? error.code : '';
      if (/^28[0-9A-Z]{3}$/.test(code)) failure('DB_AUTH');
      else if (/^(?:ERR_TLS_|ERR_SSL_|CERT_|DEPTH_ZERO_|UNABLE_TO_(?:VERIFY|GET)_)/.test(code)) failure('TLS');
      else failure(phase);
    } finally {
      try { await client?.end(); } catch { failure('CONNECT'); }
      finally { clearTimeout(timeout); }
    }
  }
}
