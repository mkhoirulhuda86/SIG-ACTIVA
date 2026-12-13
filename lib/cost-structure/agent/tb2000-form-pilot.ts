import {matchesProductionTbScope,parseAdvertisedTbScopes,tbRuntimeArchiveConfig,tbScopeKey} from './tb-production-release';
import {tbStagingCanaryPeriod,tbStagingDatabase} from './tb-staging-database';
import type {TbJobScope} from './tb-protocol';

export function tb2000FormPilot(env:Record<string,string|undefined>=process.env){
 if(env.COST_TB2000_FORM_PILOT_ENABLED!=='true'||!tbStagingDatabase(env))return null;
 const selected=tbStagingCanaryPeriod(env);
 const scope=selected&&{companyCode:'2000' as const,...selected};
 const runtime=tbRuntimeArchiveConfig(env);
 return runtime&&scope&&matchesProductionTbScope(scope,env)?{...runtime,scope}:null;
}

export function canResumeTb2000Form(body:Record<string,unknown>,scope:TbJobScope){
 return scope.companyCode==='2000'&&body.tbFormResumeCapable===true&&body.tb2000AdjustOnlyResumeCapable===true&&
  (parseAdvertisedTbScopes(body.tbFormResumeSupportedPeriods)?.some(x=>tbScopeKey(x)===tbScopeKey(scope))??false);
}
