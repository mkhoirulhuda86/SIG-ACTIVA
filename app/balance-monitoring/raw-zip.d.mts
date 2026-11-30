export function crc32(bytes:Uint8Array):number;
export function zipXlsxFiles(files:{name:string;bytes:ArrayBuffer;crc:number}[]):Blob;
