import {createPublicKey} from 'node:crypto';
import type {Prisma} from '@prisma/client';
import {user,device,reply,fail} from '@/lib/hpp/agent-server';
import {prisma} from '@/lib/prisma';
import {actualConfig} from '@/lib/settlement/actual-queue';
import {makeProdOtaHandlers} from './ota-prod-route-candidate.mjs';
import {makeProdArtifactRoute} from './ota-prod-artifact-candidate.mjs';
import {bindProductionOta} from './ota-prod-production-bindings.mjs';
import {createProcessProofVerifier} from './ota-prod-process-proof.mjs';
import {otaProfile,otaScope} from './ota-environment.mjs';
import {makePairedOtaEnrollment} from './ota-paired-enrollment.mjs';
import {makeInstallerBootstrap} from './ota-permanent-bootstrap.mjs';
const env = process.env;
const profile = otaProfile(env);
// Old one-device deployments remain pinned. Fleet enrollments pin each device once.
const legacyVerifier=createProcessProofVerifier({deviceId:profile?.deviceId,publicKey:env.SIG_OTA_DEVICE_PROOF_PUBLIC_KEY});
type ProofInput={tx:Prisma.TransactionClient;d:string;mode:string;request:unknown;attempt?:unknown;requestedSeq?:unknown;target?:unknown;baselineBoot?:unknown;presence?:unknown};
const fleetVerifier=async (request:ProofInput)=>{
 const rows=await request.tx.$queryRaw<Array<{public_key_der:Uint8Array}>>`SELECT public_key_der FROM desktop_ota.paired_device_proof WHERE device_id=${request.d}`;
 if(!rows[0])return false;
 const publicKey=createPublicKey({type:'spki',format:'der',key:Buffer.from(rows[0].public_key_der)}).export({type:'spki',format:'pem'}).toString();
 const verifier=createProcessProofVerifier({deviceId:request.d,publicKey});
 return verifier?await verifier({d:request.d,mode:request.mode,request:request.request,attempt:request.attempt,requestedSeq:request.requestedSeq,target:request.target,baselineBoot:request.baselineBoot,presence:request.presence}):false;
};
const usePairedProof=profile?.fleet||!!(profile?.deviceId&&env.SIG_OTA_BOOTSTRAP_RELEASE_ID);
const verifyProcessProof=usePairedProof?fleetVerifier:legacyVerifier;
const settlement=profile?.channel==='production'?actualConfig(env):null;
const scheduledDeviceId=settlement?.dailyEnabled?settlement.deviceId:null;
const {store,objectGrant,approvedSeed,bootstrap} = bindProductionOta({profile,env,prisma,verifyProcessProof,scheduledDeviceId});
export const enroll=makePairedOtaEnrollment({prisma,profile,device,approvedSeed,reply,fail});
export const installerBootstrap=makeInstallerBootstrap({prisma,profile,device,reply,fail,bootstrap});
export const otap=makeProdOtaHandlers({profile,user,device,reply,store,authFailure:fail});
export const artifact=makeProdArtifactRoute({profile,device,fail,store,objectGrant});

// Caller supplies only an identity already authenticated by device(req).
// This is discovery, not a package or permission to stop the agent.
export async function normalHeartbeatOta(req:{nextUrl:{origin:string}}, deviceId:string){
 if(!store||!otaScope(profile,req.nextUrl.origin,deviceId))return null;
 try{return await store.heartbeatHint(deviceId);}catch{return null;}
}
