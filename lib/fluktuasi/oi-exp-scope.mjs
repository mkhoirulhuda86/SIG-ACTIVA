import {fagll03Job} from './fagll03-job.mjs';

export const OI_EXP_COMPANY_CODES=Object.freeze(['2000','7900','7000']);

// The existing account detail sheets are the scope, not the latest month's
// activity. Query account keys only; never bring transaction JSON into a job.
export async function makeSigActivaOiExpJob(db,{period,itemMode,from,to,keyDate}){
 if(itemMode!=='all')throw new Error('OI/EXP wajib All Items');
 const accounts=await db.fluktuasiSheetRows.findMany({select:{accountCode:true},orderBy:{accountCode:'asc'},take:1001});
 if(accounts.length>1000)throw new Error('Cakupan akun OI/EXP melebihi batas');
 return validateSigActivaOiExpJob({period,itemMode,from,to,keyDate,accounts:accounts.map(a=>a.accountCode.trim()),companies:[...OI_EXP_COMPANY_CODES]});
}

export function validateSigActivaOiExpJob(input){
 if(input?.itemMode!=='all')throw new Error('OI/EXP wajib All Items');
 if(!Array.isArray(input.accounts)||input.accounts.length===0)throw new Error('G/L account wajib diisi');
 if(!Array.isArray(input.companies)||input.companies.length===0)throw new Error('Company code wajib diisi');
 const job=fagll03Job(input);
 if(job.companies.length!==OI_EXP_COMPANY_CODES.length||!OI_EXP_COMPANY_CODES.every(code=>job.companies.includes(code)))throw new Error('Cakupan company code OI/EXP tidak sesuai');
 return job;
}