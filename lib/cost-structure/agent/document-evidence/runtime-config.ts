import { productionTbArchiveConfig } from '../tb-production-release';
import { evidenceDevice } from './repository';

export function documentEvidenceRuntime(env=process.env) {
  if(env.COST_TB_DOCUMENT_EVIDENCE_ENABLED!=='true')return null;
  const config=productionTbArchiveConfig(env), raw=env.COST_TB_DOCUMENT_EVIDENCE_FROM;
  if(!config||!raw||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(raw))return null;
  const rolloutStart=new Date(raw);
  if(!Number.isFinite(rolloutStart.valueOf())||rolloutStart.toISOString().replace('.000','')!==raw)return null;
  const device=evidenceDevice(config.deviceId,config.deviceId);
  return device?{device,rolloutStart}:null;
}
