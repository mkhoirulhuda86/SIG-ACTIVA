import type {ScopedNoProductionGiTrust} from './tb7000-scoped-no-production-gi';
import { matchesProductionTbScope,parseAdvertisedTbScopes,tbRuntimeArchiveConfig,tbScopeKey } from './tb-production-release';
import {matchesNoProductionGiScope} from './tb7000-no-production-gi';
import { parseTbJobScope,type TbJobScope } from './tb-protocol';
import { tbStagingDatabase,tbStagingCanaryPeriod } from './tb-staging-database';

export const tb7000PilotScope={companyCode:'7000',fiscalYear:2026,fiscalPeriod:10} as const;
export function tb7000FormPilot(env:Record<string,string|undefined>=process.env){
  const pilot=tbStagingCanaryPeriod(env);
  const scope=pilot&&{...pilot,companyCode:'7000' as const};
  const general=env.COST_TB_FORM_PILOT_ENABLED==='true';
  const scopedForm=env.COST_TB7000_SCOPED_FORM_STAGING_ENABLED==='true'&&general;
  const legacy=env.COST_TB_OCT_RESUME_PILOT_ENABLED==='true'&&scope&&tbScopeKey(scope)===tbScopeKey(tb7000PilotScope);
  if(!scope||(!scopedForm&&tbScopeKey(scope)!==tbScopeKey(tb7000PilotScope))||(!general&&!legacy)||!tbStagingDatabase(env)||!matchesProductionTbScope(scope,env))return null;
  const runtime=tbRuntimeArchiveConfig(env);
  const materials=(env.COST_TB_FORM_PILOT_MATERIALS??(legacy?env.COST_TB_OCT_RESUME_PILOT_MATERIALS:undefined)??'').split(',').map(x=>x.trim());
  if(!runtime || materials.length!==2 || new Set(materials.map(x=>x.replaceAll('-',''))).size!==2 || !materials.every(x=>/^\d{3}-\d{3}-\d{4}$/.test(x)))return null;
  const collector=env.COST_TB_FORM_DMO_COLLECTOR_SHA256;
  const dmoCollectorSha256=general&&collector&&/^[a-f0-9]{64}$/.test(collector)?collector:undefined;
  const candidate=env.COST_TB7000_NO_PRODUCTION_GI_MATERIAL;
  const noProductionGi=!scopedForm&&env.COST_TB7000_NO_PRODUCTION_GI_PREVIEW_ENABLED==='true'&&matchesNoProductionGiScope(scope)&&
    dmoCollectorSha256&&candidate&&materials.includes(candidate)?{collectorSha256:dmoCollectorSha256,material:candidate}:undefined;
  const scopedCollector=env.COST_TB7000_SCOPED_NO_PRODUCTION_GI_COLLECTOR_SHA256??'';
  const scopedMaterial=env.COST_TB7000_SCOPED_NO_PRODUCTION_GI_MATERIAL??'';
  const scopedPlant=env.COST_TB7000_SCOPED_NO_PRODUCTION_GI_PLANT??'';
  const scopedNoProductionGi:ScopedNoProductionGiTrust|undefined=scopedForm&&
    env.COST_TB7000_SCOPED_NO_PRODUCTION_GI_ENABLED==='true'&&!!env.COST_TB_STAGING_PILOT_PERIOD?.trim()&&
    /^[a-f0-9]{64}$/.test(scopedCollector)&&scopedMaterial===materials[1]&&/^\d{4}$/.test(scopedPlant)?
    {scope,collectorSha256:scopedCollector,material:scopedMaterial,plant:scopedPlant}:undefined;
  return {...runtime,materials,scope,scopedForm,scopedNoProductionGi,dmoCollectorSha256:scopedForm?undefined:dmoCollectorSha256,noProductionGi,simulateAdjustment:!!legacy&&!general};
}

export function canResumeTb7000Form(body:Record<string,unknown>,scope:TbJobScope,scopedForm=tbScopeKey(scope)!==tbScopeKey(tb7000PilotScope)){
  if(scope.companyCode!=='7000'||body.tbFormResumeCapable!==true||(scopedForm&&body.tb7000ScopedFormCapable!==true))return false;
  if(!Object.hasOwn(body,'tbFormResumeSupportedPeriods'))return !scopedForm&&tbScopeKey(scope)===tbScopeKey(tb7000PilotScope);
  return parseAdvertisedTbScopes(body.tbFormResumeSupportedPeriods)?.some(s=>tbScopeKey(s)===tbScopeKey(scope))??false;
}

/** Explicitly installed Preview-only recovery. Never use this for a fresh or Production job. */
export function tb7000CaptureRecoveryPilot(env:Record<string,string|undefined>=process.env){
  const config=tb7000FormPilot(env);
  return env.COST_TB7000_CAPTURE_RECOVERY_PREVIEW_ENABLED==='true'&&config&&
    !config.scopedForm&&matchesNoProductionGiScope(config.scope)?config:null;
}

/** Operator pins one existing terminal stage job; a general capture stays ineligible. */
export function tb7000FullCaptureRecoveryJob(env:Record<string,string|undefined>=process.env){
  const jobId=env.COST_TB7000_FULL_CAPTURE_RECOVERY_JOB;
  return tb7000CaptureRecoveryPilot(env)?.noProductionGi&&jobId&&
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(jobId)?jobId:null;
}

/** One existing job only; never enabled by the ordinary form or capture flags. */
export function tb7000FormRetryPin(env:Record<string,string|undefined>=process.env){
  const config=tb7000FormPilot(env);
  const jobId=env.COST_TB7000_FORM_RETRY_JOB;
  const sourceSha256=env.COST_TB7000_FORM_RETRY_SOURCE_SHA256;
  const inputsSha256=env.COST_TB7000_FORM_RETRY_INPUTS_SHA256;
  return config?.noProductionGi&&matchesNoProductionGiScope(config.scope)&&
    jobId&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(jobId)&&
    sourceSha256&&/^[a-f0-9]{64}$/.test(sourceSha256)&&inputsSha256&&/^[a-f0-9]{64}$/.test(inputsSha256)&&sourceSha256!==inputsSha256?
    {config,jobId,sourceSha256,inputsSha256}:null;
}

export function tb7000ScopedCaptureWindow(scope:TbJobScope){
 const exact=parseTbJobScope(scope);
 if(!exact||exact.companyCode!=='7000')return null;
 const iso=(date:Date)=>date.toISOString().slice(0,10);
 return {postingFrom:iso(new Date(Date.UTC(exact.fiscalYear,exact.fiscalPeriod-1,1))),
   postingTo:iso(new Date(Date.UTC(exact.fiscalYear,exact.fiscalPeriod,0)))};
}

export function matchesTb7000ScopedCaptureWindow(value:unknown,scope:TbJobScope){
 const expected=tb7000ScopedCaptureWindow(scope);
 if(!expected||!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==2)return false;
 const r=value as Record<string,unknown>;
 return r.postingFrom===expected.postingFrom&&r.postingTo===expected.postingTo;
}
