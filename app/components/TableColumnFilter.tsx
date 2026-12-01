'use client';

import React, { useState, useRef } from 'react';
import { Search, X } from 'lucide-react';

export type ColumnFilters = Readonly<Record<string, string>>;
export const EMPTY_COLUMN_FILTERS: ColumnFilters = Object.freeze({});

// Only evaluate the values for columns being filtered. Multiple columns are ANDed.
export function matchesColumnFilters(filters: ColumnFilters, getValue: (column: string) => unknown): boolean {
  return Object.entries(filters).every(([column, query]) => {
    const needle = query.replace(/\s+/g, ' ').trim().toLocaleLowerCase('id-ID');
    if (!needle) return true;
    const value = getValue(column);
    const alternatives = Array.isArray(value) ? value : [value];
    return alternatives.some(v => String(v ?? '-').replace(/\s+/g, ' ').toLocaleLowerCase('id-ID').includes(needle));
  });
}

export default function TableColumnFilter({ label, value, onChange, iconOnly = false, searchLabel = label }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  iconOnly?: boolean;
  searchLabel?: string;
}) {
  const [editing, setEditing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const active = !!value.trim();
  const visible = editing || active;
  return (
    <div className="sig-column-filter inline-flex flex-col items-stretch max-w-full align-middle" onClick={event => event.stopPropagation()} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
        setEditing(false);
        if (!value.trim() && value) onChange('');
      }
    }}>
      <button type="button" aria-label={`Filter ${searchLabel}`} aria-expanded={visible}
        title={`Klik untuk filter ${searchLabel}`} data-active={active}
        className="sig-column-filter-trigger inline-flex items-center gap-1 font-inherit text-inherit uppercase tracking-inherit focus-visible:outline focus-visible:outline-2 rounded"
        onClick={() => {
          if (editing && !active) { setEditing(false); return; }
          setEditing(true);
          requestAnimationFrame(() => inputRef.current?.focus());
        }}>
        {!iconOnly && label}
        <Search size={11} aria-hidden="true" className="shrink-0" />
      </button>
      {visible && (
        <div className="relative mt-1.5 w-full min-w-[92px] max-w-[180px]">
          <input ref={inputRef} type="text" value={value} aria-label={`Cari ${searchLabel}`}
            placeholder="Cari..." autoComplete="off"
            onChange={event => onChange(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Escape') { onChange(''); setEditing(false); event.currentTarget.blur(); }
              else if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
            }}
            className="sig-column-filter-input w-full rounded-md border border-slate-200 bg-white text-slate-800 px-2 py-1 pr-6 text-xs font-normal normal-case tracking-normal shadow-sm outline-none focus:ring-2 focus:ring-red-400/50" />
          {active && (
            <button type="button" aria-label={`Hapus filter ${searchLabel}`}
              className="sig-column-filter-clear absolute right-1 top-1/2 -translate-y-1/2 rounded p-0.5 text-red-800 hover:text-red-900"
              onClick={() => { onChange(''); setEditing(false); }}>
              <X size={12} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
