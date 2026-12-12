import { createHash } from 'node:crypto';

export const VERIFIED_TB7000_R1_SHA256='b6013fc6b633b4c39ddde39c27a9819ff0daf46878321c23ea54b0eba01846c2';
const COAL_RECONCILIATION_DIGEST='530c257e5c2858b2fad2783dbb3f6d0876b45de2f2167a195f56c1ce19f64e55';

export function matchesNettedCoalReference(coal:string|undefined,inbound:string|undefined){
  if(coal===undefined||inbound===undefined)return false;
  return createHash('sha256').update(coal+'|'+inbound).digest('hex')===COAL_RECONCILIATION_DIGEST;
}
