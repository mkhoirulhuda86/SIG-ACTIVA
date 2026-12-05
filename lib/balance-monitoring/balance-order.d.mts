export function accountRank(value:string):number;
export function compareAccountGroups(a:string,b:string):number;
export function compareCategories(a:string,b:string):number;
export function compareReportRows(a:Record<string,unknown>,b:Record<string,unknown>):number;
export function compareBalanceParts(a:{sheet:string;partNo:number},b:{sheet:string;partNo:number}):number;
