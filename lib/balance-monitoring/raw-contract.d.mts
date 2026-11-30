export const RAW_FIELDS:string[];
export const RAW_LABELS:string[];
export const IDX:Record<string,number>;
export function rawArray(row:Record<string,unknown>):unknown[];
export function keyRow(values:unknown[]):Record<string,unknown>;
export function exportValue(value:unknown,index:number):unknown;
