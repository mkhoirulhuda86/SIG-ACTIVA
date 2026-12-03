export const AGENT_STATES = ['READY','WAITING_LOGIN','SAP_BLOCKED','RUNNING'] as const;
export type AgentState = typeof AGENT_STATES[number];
export function isAgentState(value: unknown):value is AgentState {
 return AGENT_STATES.some(state=>state===value);
}
export const AGENT_OFFLINE_MS = 60_000;
export function presence(device:{revokedAt:string|null;lastSeenAt:string|null;runtimeState?:string|null},now:number){
 if(device.revokedAt)return {label:'Dicabut',tone:'muted'};
 if(!device.lastSeenAt)return {label:'Belum terhubung',tone:'muted'};
 const at=Date.parse(device.lastSeenAt);
 if(!Number.isFinite(at)||now-at>=AGENT_OFFLINE_MS)return {label:'Offline',tone:'offline'};
 switch(device.runtimeState){
  case 'WAITING_LOGIN':return {label:'Menunggu Login SAP',tone:'waiting'};
  case 'SAP_BLOCKED':return {label:'SAP Belum Siap',tone:'waiting'};
  case 'RUNNING':return {label:'Sedang Menarik',tone:'online'};
  default:return {label:'Online',tone:'online'};
 }
}
