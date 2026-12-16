import { Prisma } from '@prisma/client';
import { AgentError } from '@/lib/hpp/agent-server';
import { prisma } from '@/lib/prisma';

function missingPreferenceTable(error:unknown){
  return error instanceof Prisma.PrismaClientKnownRequestError &&
    (error.code==='P2021'||(error.code==='P2010'&&error.meta?.code==='42P01'));
}

export async function readSettlementHistoryPreference(userId:number){
  try{
    const [item]=await prisma.$queryRaw<{hiddenBefore:string|null}[]>`
      SELECT "hiddenBefore"::text AS "hiddenBefore" FROM public."SettlementHistoryPreference" WHERE "userId"=${userId}`;
    return {available:true,hiddenBefore:item?.hiddenBefore??null};
  }catch(e){
    if(missingPreferenceTable(e))return {available:false,hiddenBefore:null};
    throw e;
  }
}

export async function saveSettlementHistoryPreference(userId:number,action:'CLEAR'|'RESTORE'){
  try{
    const [item]=await prisma.$queryRaw<{hiddenBefore:string|null}[]>`
      INSERT INTO public."SettlementHistoryPreference" ("userId","hiddenBefore")
      VALUES (${userId},CASE WHEN ${action}='CLEAR' THEN clock_timestamp() ELSE NULL END)
      ON CONFLICT("userId") DO UPDATE SET "hiddenBefore"=
        CASE WHEN ${action}='CLEAR' THEN clock_timestamp() ELSE NULL END
      RETURNING "hiddenBefore"::text AS "hiddenBefore"`;
    return item;
  }catch(e){
    if(missingPreferenceTable(e))throw new AgentError('Pengaturan histori belum tersedia.',503);
    throw e;
  }
}
