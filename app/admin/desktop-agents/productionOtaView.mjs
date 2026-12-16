const states = Object.freeze({IDLE:'Siap',QUEUED:'Dalam antrean',CLAIMED:'Paket sedang disiapkan',INSTALLING:'Sedang memasang dan memulai ulang',SUCCEEDED:'Update berhasil',ROLLED_BACK:'Versi sebelumnya dipulihkan',UNKNOWN:'Hasil belum terverifikasi',CANCELLED:'Dibatalkan'});
export const otaLabels = states;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const ver = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/;
export function parseOtaListing(x) {
 const d=x?.device;if(!d||typeof d.id!=='string'||!uuid.test(d.id)||
 !Object.hasOwn(states,d.state)||typeof d.eligible!=='boolean'||
 !(d.installedVersion===null||typeof d.installedVersion==='string'&&ver.test(d.installedVersion)))return null;
 const r=d.availableRelease;
 if(r!==null&&(!r||typeof r.id!=='string'||!uuid.test(r.id)||typeof r.version!=='string'||!ver.test(r.version)))return null;
 return {id:d.id,state:d.state,eligible:d.eligible,installedVersion:d.installedVersion,availableRelease:r===null?null:{id:r.id,version:r.version}};
}
export function otaCanQueue(d) {
 return !!(d?.eligible&&d.installedVersion&&d.availableRelease&&d.installedVersion!==d.availableRelease.version&&
 ['IDLE','SUCCEEDED','ROLLED_BACK','CANCELLED'].includes(d.state));
}
