import { matchesProductionTbScope,tbRuntimeArchiveConfig } from './tb-production-release';
import { tbStagingDatabase } from './tb-staging-database';

export const tb7000PilotScope={companyCode:'7000',fiscalYear:2026,fiscalPeriod:10} as const;
export function tb7000FormPilot(env=process.env){
  if(env.COST_TB_OCT_RESUME_PILOT_ENABLED!=='true'||!tbStagingDatabase(env)||
     !matchesProductionTbScope(tb7000PilotScope,env))return null;
  const runtime=tbRuntimeArchiveConfig(env);
  const materials=(env.COST_TB_OCT_RESUME_PILOT_MATERIALS??'').split(',').map(x=>x.trim());
  if(!runtime || materials.length!==2 || new Set(materials.map(x=>x.replaceAll('-',''))).size!==2 || !materials.every(x=>/^\d{3}-\d{3}-\d{4}$/.test(x)))return null;
  return {...runtime,materials};
}
