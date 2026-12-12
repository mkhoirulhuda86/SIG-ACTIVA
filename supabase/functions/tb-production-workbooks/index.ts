import { makeWorkbookArchiveHandler } from './handler.mjs';

// The digest is injected per production deployment. The checked-in default denies all requests.
const digest = Deno.env.get('COST_TB_PRODUCTION_ARCHIVE_CAPABILITY_SHA256') ?? '';
const modern = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
const key = typeof modern.default === 'string' ? modern.default : (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
Deno.serve(makeWorkbookArchiveHandler({accessDigest:digest,storageKey:key}));
