export class HybridError extends Error {status:number; constructor(message:string,status?:number)}
export function normalizeHybridManifest(v:unknown):any;
export function createHybridUpload(options:{db:any;storage:any;moduleBudget?:number;snapshotBudget?:number;databaseBudget?:number;leaseMs?:number;clock?:()=>Date}):{dispatch(v:unknown,uid:number):Promise<any>;list(uid:number):Promise<any>};
