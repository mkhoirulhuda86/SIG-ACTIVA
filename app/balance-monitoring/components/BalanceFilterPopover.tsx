'use client';
import {useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {Filter,RotateCcw,X} from 'lucide-react';
const btn='inline-flex items-center justify-center gap-2 rounded-md border border-border bg-card px-3 py-2 text-sm font-medium transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-red-600';
export type BalanceFilterProps={children:ReactNode;activeCount:number;onReset:()=>void;disabled?:boolean;chips?:ReactNode};
/** Controlled filters remain mounted while panel is closed. Only the popover's visibility is local state. */
export default function BalanceFilterPopover({children,activeCount,onReset,disabled=false,chips}:BalanceFilterProps){
 const [open,setOpen]=useState(false);const region=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null);const panelId=useId();
 useEffect(()=>{if(!open)return;function outside(event:PointerEvent){if(event.target instanceof Node&&!region.current?.contains(event.target))setOpen(false);}function escape(event:KeyboardEvent){if(event.key==='Escape'){event.preventDefault();setOpen(false);trigger.current?.focus();}}
 document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape);return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape);};},[open]);
 function close(){setOpen(false);trigger.current?.focus();}
 return <div ref={region} className="relative flex flex-col items-end"><div className="flex items-center gap-2"><button ref={trigger} type="button" aria-expanded={open} aria-controls={panelId} disabled={disabled} className={btn+(open?' border-red-300 bg-red-50 text-red-800':'')} onClick={()=>setOpen(v=>!v)}><Filter size={15}/>Filter{activeCount>0&&<span aria-label={`${activeCount} filter aktif`} className="rounded-full bg-red-100 px-1.5 text-xs font-semibold text-red-800">{activeCount}</span>}</button><button type="button" disabled={disabled} className={btn} onClick={()=>{onReset();setOpen(false);}}><RotateCcw size={15}/>Reset</button></div>
 <section id={panelId} hidden={!open} aria-label="Filter analisis" style={{width:"min(740px, calc(100vw - 32px))"}} className="absolute right-0 top-full z-50 mt-2 max-h-[65vh] overflow-auto rounded-xl border border-border bg-card p-4 shadow-xl motion-safe:animate-in motion-safe:fade-in"><div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-semibold">Filter analisis</h2><button type="button" onClick={close} aria-label="Tutup filter" className="rounded-md p-1 hover:bg-muted"><X size={17}/></button></div><div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{children}</div>{chips&&<div className="mt-3 flex flex-wrap gap-2 border-t border-border pt-3">{chips}</div>}</section>
 </div>;
}
