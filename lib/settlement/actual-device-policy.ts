const validId=(value:string)=>/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value);

export function settlementDeviceIds(primary:string, additional?:string):string[] | null {
  const values = !additional?.trim() ? [] : additional.split(',').map(id=>id.trim());
  if(!validId(primary)||values.length>19||values.some(id=>!validId(id)))return null;
  return [...new Set([primary,...values])];
}

export function scopeSettlementDevice<T extends {deviceId:string; dailyEnabled?:boolean; eligibleDeviceIds:readonly string[]}>(cfg:T, deviceId:string):T|null {
  if(!cfg.eligibleDeviceIds.includes(deviceId))return null;
  return {...cfg,deviceId,dailyEnabled:cfg.dailyEnabled===true&&deviceId===cfg.deviceId};
}
