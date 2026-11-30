'use client';
import type {ReactNode} from 'react';
import {ArrowRight} from 'lucide-react';
import BalanceFilterPopover,{type BalanceFilterProps} from './BalanceFilterPopover';
type Props=BalanceFilterProps&{title:string;subtitle:ReactNode;onSummary?:()=>void};
export default function BalancePageHeading({title,subtitle,onSummary,...filters}:Props){return <div className="mb-4 flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><h1 className="text-xl font-semibold tracking-tight md:text-2xl">{title}</h1><div className="mt-1 text-xs text-muted-foreground">{subtitle}</div></div><div className="ml-auto flex flex-col items-end gap-2">{onSummary&&<button type="button" onClick={onSummary} className="inline-flex items-center gap-2 rounded-md border border-border bg-card px-3 py-2 text-sm hover:bg-muted">Lihat Summary Acc<ArrowRight size={15}/></button>}<BalanceFilterPopover {...filters}/></div></div>;}
