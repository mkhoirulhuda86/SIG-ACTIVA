// Only unambiguous terminal rows may be hidden. Unknown timestamps/statuses fail visible.
const terminalStatuses=new Set(['DONE','EXPIRED']);
/** @param {{status:string,updatedAt?:string,result?:{status?:string}|null}} job */
function clearableTimestamp(job){
 if(!terminalStatuses.has(job.status)||job.result?.status==='ACTUAL_UNVERIFIED'||job.result?.status==='UNVERIFIED'||typeof job.updatedAt!=='string')return 0;
 const time=Date.parse(job.updatedAt);
 return Number.isSafeInteger(time)&&time>0?time:0;
}
/** @param {{status:string,updatedAt?:string,result?:{status?:string}|null}} job @param {number} before */
export function settlementHistoryIsVisible(job,before){
 const timestamp=clearableTimestamp(job);
 return timestamp===0||timestamp>before;
}
/** @param {{status:string,updatedAt?:string,result?:{status?:string}|null}[]} jobs @param {number} before */
export function settlementHistoryClearCutoff(jobs,before){
 return jobs.reduce((latest,job)=>Math.max(latest,clearableTimestamp(job)),before);
}
