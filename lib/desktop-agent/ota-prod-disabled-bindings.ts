import {user,device,reply,fail} from '@/lib/hpp/agent-server';
import {prisma} from '@/lib/prisma';
import {makeProdOtaHandlers} from './ota-prod-route-candidate.mjs';
import {makeProdArtifactRoute} from './ota-prod-artifact-candidate.mjs';
import {bindProductionOta} from './ota-prod-production-bindings.mjs';
import {createProcessProofVerifier} from './ota-prod-process-proof.mjs';
import {otaProfile} from './ota-environment.mjs';
const env = process.env;
const profile = otaProfile(env);
// Pin only the single reviewed enrolled device's independently controlled Windows proof key.
const verifyProcessProof=createProcessProofVerifier({deviceId:profile?.deviceId,publicKey:env.SIG_OTA_DEVICE_PROOF_PUBLIC_KEY});
const {store,objectGrant} = bindProductionOta({profile,env,prisma,verifyProcessProof});
export const otap=makeProdOtaHandlers({profile,user,device,reply,store,authFailure:fail});
export const artifact=makeProdArtifactRoute({profile,device,fail,store,objectGrant});
