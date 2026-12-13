import {randomUUID} from 'node:crypto';
import {prisma} from '@/lib/prisma';
import {AgentError,secret,sha} from '@/lib/hpp/agent-server';

export const deviceSummary={id:true,name:true,createdAt:true,lastSeenAt:true,runtimeState:true,revokedAt:true} as const;
export async function registerDesktopDevice(name:unknown,actorId:number) {
 if(typeof name!=='string'||!name.trim()||name.trim().length>80||/[\u0000-\u001f\u007f]/.test(name))
  throw new AgentError('Nama perangkat tidak valid.',400);
 const token=secret();
 const device=await prisma.desktopAgentDevice.create({data:{id:randomUUID(),name:name.trim(),tokenHash:sha(token),createdById:actorId},select:deviceSummary});
 return {device,token};
}
