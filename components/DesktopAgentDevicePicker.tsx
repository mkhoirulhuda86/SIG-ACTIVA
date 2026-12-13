"use client";
import type { SelectableAgentDevice } from '@/lib/desktop-agent/device-picker';
import { selectableAgentDevices } from '@/lib/desktop-agent/device-picker';

export default function DesktopAgentDevicePicker({devices,value,onChange,className,disabled=false}:{
  devices:readonly SelectableAgentDevice[];
  value:string;
  onChange:(id:string)=>void;
  className?:string;
  disabled?:boolean;
}){
  const options=selectableAgentDevices(devices);
  return <select className={className} value={options.some(device=>device.id===value)?value:''}
    onChange={e=>onChange(e.target.value)} disabled={disabled||!options.length}>
    <option value="">{options.length?'Pilih perangkat':'Tidak ada perangkat yang diizinkan'}</option>
    {options.map(device=><option value={device.id} key={device.id}>{device.name}</option>)}
  </select>;
}
