'use client';
import {useEffect,useState} from 'react';
import DesktopAgentUpdates,{type OtaAdminListing} from './DesktopAgentUpdates';

const endpoint='/api/admin/desktop-agent/ota';
export default function DesktopAgentOtaPreview(){
 const [listing,setListing]=useState<OtaAdminListing|null>(null);
 const [ready,setReady]=useState(false);
 const [loading,setLoading]=useState(true);
 const [failed,setFailed]=useState(false);
 const [revision,setRevision]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();
  let fetching=false;
  async function refresh(){
   if(fetching||controller.signal.aborted)return;
   fetching=true;
   try{
    const r=await fetch(endpoint,{cache:'no-store',signal:controller.signal});
    if(r.status===404||r.status===401||r.status===403){
     if(!controller.signal.aborted){setReady(false);setListing(null);setFailed(false);}
     return;
    }
    if(!r.ok)throw Error();
    const value=await r.json() as OtaAdminListing;
    if(!Array.isArray(value?.releases)||!Array.isArray(value?.devices)||!Array.isArray(value?.progress))throw Error();
    if(!controller.signal.aborted){setReady(true);setListing(value);setFailed(false);}
   }catch{if(!controller.signal.aborted){setReady(true);setFailed(true);}}
   finally{fetching=false;if(!controller.signal.aborted)setLoading(false);}
  }
  void refresh();
  const timer=window.setInterval(()=>{if(!document.hidden)void refresh();},15000);
  return()=>{window.clearInterval(timer);controller.abort();};
 },[revision]);
 if(!ready)return null;
 return <DesktopAgentUpdates listing={listing} loading={loading} readFailed={failed}
  onRefresh={()=>{setLoading(true);setRevision(v=>v+1);}}
  onQueue={async(releaseId,deviceIds)=>{
   const r=await fetch(endpoint,{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action:'assign',releaseId,deviceIds})});
   if(!r.ok)throw Error('Update belum dikonfirmasi.');
   const acknowledgment=await r.json().catch(()=>null);
   if(!acknowledgment)throw Error('Update belum dikonfirmasi.');
  }}/>;
}
