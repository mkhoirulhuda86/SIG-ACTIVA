import 'server-only';
import {createPrivateArchiveStorage} from './private-archive-storage.mjs';
// Separate private bucket. Bucket provisioning is an explicit deployment step.
export function balanceArchiveStorage(){
 const url=process.env.SUPABASE_URL,serviceKey=process.env.SUPABASE_SERVICE_ROLE_KEY;
 if(!url||!serviceKey)throw Error('Supabase Storage server configuration is incomplete');
 return createPrivateArchiveStorage({url,serviceKey,bucket:process.env.BALANCE_MONITORING_STORAGE_BUCKET||'balance-monitoring-raw'});
}
