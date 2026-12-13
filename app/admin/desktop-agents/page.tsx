'use client';
import {useState} from 'react';
import dynamic from 'next/dynamic';
import DesktopAgentAdmin from './DesktopAgentAdmin';
const Header=dynamic(()=>import('../../components/Header'),{ssr:false});
const Sidebar=dynamic(()=>import('../../components/Sidebar'),{ssr:false});
export default function Page(){
 const [open,setOpen]=useState(false);
 return <div className="flex min-h-screen overflow-x-hidden bg-background">
  {open&&<button className="fixed inset-0 z-40 bg-black/50 lg:hidden" aria-label="Tutup menu" onClick={()=>setOpen(false)}/>}
  <div className={'fixed inset-y-0 left-0 z-50 w-64 transform transition-transform duration-300 ease-in-out '+(open?'translate-x-0':'-translate-x-full lg:translate-x-0')}>
   <Sidebar onClose={()=>setOpen(false)}/>
  </div>
  <div className="min-w-0 flex-1 lg:ml-64">
   <Header title="Desktop Agent" subtitle="Perangkat SAP dan antrean SIG Activa" onMenuClick={()=>setOpen(v=>!v)}/>
   <main className="p-4 sm:p-6 md:p-8"><DesktopAgentAdmin/></main>
  </div>
 </div>;
}
