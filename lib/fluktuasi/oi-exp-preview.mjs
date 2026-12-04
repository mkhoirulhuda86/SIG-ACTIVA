import {validateSigActivaOiExpJob} from './oi-exp-scope.mjs';

export function isOiExpStaging(env){
 if(env.VERCEL_ENV!=='preview'||env.OI_EXP_AGENT_STAGING!=='true')return false;
 try{
  const u=new URL(env.DATABASE_URL);
  if(!['postgres:','postgresql:'].includes(u.protocol)||u.pathname!=='/postgres')return false;
  const ref='hrphqahroytajufkfkxg';
  return /^aws-[0-9]+-ap-southeast-1\.pooler\.supabase\.com$/.test(u.hostname)
   && u.username==='sig_hpp_preview_runtime.'+ref;
 }catch{return false}
}

export function restoreOiExpJob(spec){
 if(spec?.kind!=='OI_EXP_EXTRACT'||spec?.transaction!=='FAGLL03'||spec?.dates?.field!=='posting'||spec?.currency!=='IDR')throw new Error('Invalid pilot job parameters');
 return validateSigActivaOiExpJob({...spec,from:spec.dates.from,to:spec.dates.to});
}

// Hosted staging accepts fixtures only. Actual SAP data remains on the PC.
export function fixtureResult(spec){
 const j=restoreOiExpJob(spec);
 return {mode:'SYNTHETIC',period:j.period,accounts:j.accounts.map((accountCode,i)=>({accountCode,amount:i%2?-(i+1)*100:(i+1)*100,transactions:1}))};
}

export function oiExpFixturePreview(spec,result){
 const expected=fixtureResult(spec);
 if(result?.mode!=='SYNTHETIC'||result.period!==expected.period||!Array.isArray(result.accounts)||result.accounts.length!==expected.accounts.length)throw new Error('Only the exact staging fixture is allowed');
 const rows=new Map(result.accounts.map(r=>[r?.accountCode,r]));
 if(rows.size!==expected.accounts.length)throw new Error('Duplicate fixture account');
 let total=0;
 for(const e of expected.accounts){
  const a=rows.get(e.accountCode);
  if(a?.amount!==e.amount||a.transactions!==e.transactions||Object.keys(a).length!==3)throw new Error('Unexpected fixture payload');
  total+=e.amount;
 }
 if(Object.keys(result).length!==3)throw new Error('Unexpected fixture payload');
 return {mode:'SYNTHETIC',period:expected.period,accountCount:rows.size,transactionCount:rows.size,controlTotal:total,note:'Pratinjau data simulasi; tidak dipublikasikan.'};
}
