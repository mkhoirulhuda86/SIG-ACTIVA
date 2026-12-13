type EnvState='queued'|'working'|'review'|'complete'|'failed';
export function adminJobState(system:'HPP'|'TB'|'SETTLEMENT',status:string,lease:Date|null,now:Date,summary?:string|null):EnvState{
 if(status==='RUNNING'||status==='POSTING')return lease&&lease>now?'working':system==='SETTLEMENT'?'review':'failed';
 if(status==='QUEUED')return 'queued';
 if(status==='UNVERIFIED')return 'review';
 if(system==='SETTLEMENT'&&status==='DONE')return summary==='ACTUAL_COMPLETED'||summary==='NO_ORDERS'?'complete':'review';
 if(status==='REVIEW')return ['PASS_IDENTICAL','KEEP_CURRENT'].includes(summary??'')?'complete':'review';
 if(['PUBLISHED','UNCHANGED','KEPT','DONE','COMPLETE','COMPLETED','ACCEPTED'].includes(status))return 'complete';
 return 'failed';
}
