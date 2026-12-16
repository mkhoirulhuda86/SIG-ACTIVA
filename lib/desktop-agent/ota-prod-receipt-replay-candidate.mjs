import {timingSafeEqual} from 'node:crypto';
const re=/^[a-f0-9]{64}$/;
const hashEq=(a,b)=>typeof a==='string'&&typeof b==='string'&&re.test(a)&&re.test(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
export function replayFinish(receipt,d,x,proofDigest,sha){
 // All values including proofDigest canonicalized server-side by exact parser before this comparison.
 if(!receipt||receipt.device_id!==d||receipt.target_id!==x.targetId||
 receipt.generation!==x.generation||receipt.attempt!==x.attempt||receipt.outcome!==x.outcome||
 receipt.start_id!==x.startId||receipt.seq!==x.sequence||
 !hashEq(receipt.package_sha,x.packageSha256)||!hashEq(receipt.restart_hash,sha(x.restartNonce))||
 !hashEq(receipt.proof_digest,proofDigest))return null;
 return {status:receipt.outcome};
}