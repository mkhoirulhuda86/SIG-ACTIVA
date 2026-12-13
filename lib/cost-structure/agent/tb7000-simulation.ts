import type { TbJobScope } from './tb-protocol';
import { tbStagingDatabase } from './tb-staging-database';

export const TB7000_SIMULATED_DMO='SAP_LIVE_WITH_SIMULATED_DMO' as const;
export const isTb7000SimulationScope=(s:TbJobScope)=>
 s.companyCode==='7000'&&s.fiscalYear===2026&&s.fiscalPeriod===10;
export function permitsTb7000Simulation(scope:TbJobScope,env:Record<string,string|undefined>=process.env){
 return isTb7000SimulationScope(scope)&&env.COST_TB7000_SIMULATED_DMO_PREVIEW_ENABLED==='true'&&
   env.COST_TB_FORM_PILOT_ENABLED==='true'&&!!tbStagingDatabase(env);
}
export function canReportTb7000Simulation(b:Record<string,unknown>,scope:TbJobScope){
 // Unlike legacy form capability, simulation never accepts an implicit fiscal scope.
 if(b.tb7000SimulatedDmoCapable!==true||!Array.isArray(b.tbFormResumeSupportedPeriods))return false;
 return b.tbFormResumeSupportedPeriods.some(x=>x&&typeof x==='object'&&x.companyCode===scope.companyCode&&
   x.fiscalYear===scope.fiscalYear&&x.fiscalPeriod===scope.fiscalPeriod);
}
