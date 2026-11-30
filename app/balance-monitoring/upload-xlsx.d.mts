export type Manifest = {counts:Record<string,number>;total:number;missing:string[];totals:{sheet:string;currency:string;count:number;signed:string;gross:string}[]};
export type MasterRow={code?:string;gl?:string;name?:string;category?:string;group?:string;normalSide?:string|null};
export function uploadXlsx(options:{file:File;baseline:string;movement:string;api:(path:string,body?:unknown)=>Promise<any>;onProgress:(message:string)=>void;onManifest?:(manifest:Manifest)=>void|Promise<void>;signal?:AbortSignal;workerFactory?:()=>Worker}):Promise<{id:string;state:string;partial:boolean}>;
export function readMasterXlsx(options:{file:File;kind:'party'|'account';onProgress?:(message:string)=>void;workerFactory?:()=>Worker}):Promise<{valid:MasterRow[];conflicts:string[];invalid:number}>;
