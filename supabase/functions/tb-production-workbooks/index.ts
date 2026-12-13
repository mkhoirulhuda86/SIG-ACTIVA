import { makeWorkbookArchiveHandler } from './handler.mjs';

const url = Deno.env.get('SUPABASE_URL');
const staging = url === 'https://hrphqahroytajufkfkxg.supabase.co';
const production = url === 'https://qkduwopjxagzcdvzsddf.supabase.co';
const partition = staging ? 'staging' : production ? 'production' : 'unconfigured';
const digest = Deno.env.get(staging ? 'COST_TB_STAGING_ARCHIVE_CAPABILITY_SHA256' :
                                      'COST_TB_PRODUCTION_ARCHIVE_CAPABILITY_SHA256') ?? '';
const modern = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
const key = typeof modern.default === 'string' ? modern.default : (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
Deno.serve(makeWorkbookArchiveHandler({accessDigest:digest,storageKey:key,partition}));
