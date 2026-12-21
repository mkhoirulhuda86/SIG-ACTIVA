const states = Object.freeze({IDLE:'Siap',QUEUED:'Dalam antrean',CLAIMED:'Paket sedang disiapkan',INSTALLING:'Sedang memasang dan memulai ulang',SUCCEEDED:'Update berhasil',ROLLED_BACK:'Versi sebelumnya dipulihkan',UNKNOWN:'Hasil belum terverifikasi',CANCELLED:'Dibatalkan'});
export const otaLabels = states;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const ver = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/;
export function parseOtaListing(x) {
 const d=x?.device;if(!d||typeof d.id!=='string'||!uuid.test(d.id)||
 !Object.hasOwn(states,d.state)||typeof d.eligible!=='boolean'||
 !(d.installedVersion===null||typeof d.installedVersion==='string'&&ver.test(d.installedVersion)))return null;
 const r=d.availableRelease,c=d.candidateRelease??null;
 const valid=v=>v===null||!!v&&typeof v.id==='string'&&uuid.test(v.id)&&typeof v.version==='string'&&ver.test(v.version);
 if(!valid(r)||!valid(c))return null;
 return {id:d.id,state:d.state,eligible:d.eligible,installedVersion:d.installedVersion,availableRelease:r===null?null:{id:r.id,version:r.version},...(c?{candidateRelease:{id:c.id,version:c.version}}:{})};
}
export function otaCanQueue(d) {
 const offered=d?.candidateRelease??d?.availableRelease;
 return !!(d?.eligible&&d.installedVersion&&offered&&d.installedVersion!==offered.version&&
 ['IDLE','SUCCEEDED','ROLLED_BACK','CANCELLED'].includes(d.state));
}

export function otaAvailability(d, disabled=false) {
 const offered=d?.candidateRelease??d?.availableRelease;
 if(!d?.installedVersion)return {button:'Update',hint:'Versi perangkat belum terverifikasi.'};
 if(!offered||d.installedVersion===offered.version)return {button:'Update',hint:'Belum ada paket OTA yang lebih baru.'};
 const button='Update ke '+offered.version;
 if(['QUEUED','CLAIMED','INSTALLING'].includes(d.state))return {button,hint:'Pembaruan sedang diproses. Biarkan Desktop Agent tetap berjalan.'};
 if(d.state==='UNKNOWN')return {button,hint:'Hasil pembaruan sebelumnya perlu diverifikasi dulu.'};
 if(disabled||!d.eligible)return {button,hint:'Versi baru tersedia. Update bisa dimulai saat Desktop Agent online dan antrean kosong.'};
 return {button,hint:'Desktop Agent akan memulai ulang untuk memasang versi ini.'};
}
