import pg from 'pg';
import {guardOtaPreviewDatabaseConfig,isOtaPreviewCandidate,otaStageConfigurationCode} from '../lib/desktop-agent/ota-stage-safety.mjs';

// Never echo a driver-provided message, code, target or credential.
function connectionCause(error) {
  const known = new Set(['ENOTFOUND','EAI_AGAIN','ENETUNREACH','ECONNREFUSED']);
  const code = typeof error?.code === 'string' ? error.code : '';
  if (known.has(code)) return code;
  if (code === 'XX000') return 'UPSTREAM_XX000';
  if (['ECONNRESET','EPIPE','08003','08006','57P01','57P02','57P03'].includes(code) ||
      ['Connection terminated unexpectedly','Connection terminated'].includes(error?.message)) return 'SERVER_CLOSED';
  return null;
}

if (isOtaPreviewCandidate(process.env)) {
  const failure = (code, ...labels) => {
    console.error('OTA_PREVIEW_RELEASE_GATE_FAILED', code, ...labels);
    process.exitCode = 1;
  };
  const configCode = otaStageConfigurationCode(process.env);
  if (configCode) failure(configCode);
  else {
    let client;
    let phase = 'CONNECT';
    let mode = null;
    const timeout = setTimeout(() => {
      failure(phase, ...(mode && phase === 'CONNECT' ? [mode] : []));
      process.exit(1);
    }, 6500);
    timeout.unref();
    try {
      const database = guardOtaPreviewDatabaseConfig(process.env);
      const url = new URL(database.connectionString);
      mode = decodeURIComponent(url.username) === 'postgres' ? 'MODE_DIRECT' :
        url.port === '6543' ? 'MODE_TRANSACTION' : 'MODE_SESSION';
      client = new pg.Client({...database,connectionTimeoutMillis:2500,query_timeout:2200});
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
      const context = mode ? [mode] : [];
      if (/^28[0-9A-Z]{3}$/.test(code)) failure('DB_AUTH', ...context);
      else if (/^(?:ERR_TLS_|ERR_SSL_|CERT_|DEPTH_ZERO_|SELF_SIGNED_|UNABLE_TO_(?:VERIFY|GET)_)/.test(code)) failure('TLS', ...context);
      else if (phase === 'CONNECT') {
        const cause = connectionCause(error);
        failure(phase, ...context, ...(cause ? [cause] : []));
      } else failure(phase);
    } finally {
      try { await client?.end(); } catch { failure('CONNECT'); }
      finally { clearTimeout(timeout); }
    }
  }
}
