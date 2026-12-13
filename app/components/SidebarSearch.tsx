'use client';

import Link from 'next/link';
import { Search, X } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { searchMenu, type MenuDestination } from '@/lib/navigation/search';

export default function SidebarSearch({ destinations, onNavigate }: {
  destinations: readonly MenuDestination[];
  onNavigate: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const navigatedRef = useRef(false);
  const id = useId();
  const results = open ? searchMenu(destinations, query) : [];

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.shiftKey ||
          !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
      // Respect edit controls and an already-open modal, e.g. a form confirmation.
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])') ||
          document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
      event.preventDefault();
      openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      navigatedRef.current = false;
      setQuery('');
      setOpen(true);
    }
    document.addEventListener('keydown', handleShortcut);
    return () => document.removeEventListener('keydown', handleShortcut);
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    inputRef.current?.focus();
  }, [open]);

  function restoreFocus() {
    setOpen(false);
    if (navigatedRef.current) return;
    const prior = openerRef.current;
    if (prior?.isConnected && prior !== document.body && prior.getClientRects().length &&
        getComputedStyle(prior).visibility !== 'hidden') {
      prior.focus();
    } else {
      document.querySelector<HTMLElement>('[data-sig-menu-trigger]')?.focus();
    }
  }

  return <>
    <button
      type="button"
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-controls={open ? id : undefined}
      aria-keyshortcuts="Control+k Meta+k"
      onClick={event => {
        openerRef.current = event.currentTarget;
        navigatedRef.current = false;
        setQuery('');
        setOpen(true);
      }}
      className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-lg border border-sidebar-border px-3 text-left text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
    >
      <Search size={16} aria-hidden="true" />
      <span className="min-w-0 flex-1">Cari menu</span>
      <kbd aria-hidden="true" className="hidden rounded border border-sidebar-border px-1.5 py-0.5 text-[10px] sm:inline">Ctrl/⌘ K</kbd>
    </button>
    {open && createPortal(
      <dialog
        id={id}
        ref={dialogRef}
        aria-labelledby={`${id}-title`}
        onClose={restoreFocus}
        onKeyDown={event => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
          // A search input can consume Escape to clear its value before native dialog cancel.
          event.preventDefault();
          event.stopPropagation();
          dialogRef.current?.close();
        }}
        className="fixed inset-0 m-auto max-h-[min(80dvh,36rem)] w-[calc(100%-2rem)] max-w-lg overflow-auto rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-xl backdrop:bg-black/50 sm:p-5"
      >
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 id={`${id}-title`} className="text-base font-semibold">Cari menu</h2>
          <button type="button" aria-label="Tutup pencarian menu" onClick={() => dialogRef.current?.close()} className="grid size-11 cursor-pointer place-items-center rounded-lg hover:bg-accent">
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <label htmlFor={`${id}-query`} className="mb-1.5 block text-sm font-medium">Nama atau bagian menu</label>
        <input
          type="search"
          id={`${id}-query`}
          ref={inputRef}
          value={query}
          onChange={event => setQuery(event.target.value)}
          autoComplete="off"
          className="min-h-11 w-full rounded-lg border border-input bg-background px-3 py-2 text-base text-foreground"
          placeholder="Contoh: Accrual, HPP, atau Cycle"
        />
        <p role="status" aria-atomic="true" className="mb-2 mt-3 text-xs text-muted-foreground">
          {results.length ? `${results.length} menu ditemukan` : 'Tidak ada menu yang cocok. Coba nama atau bagian menu lain.'}
        </p>
        <ul className="space-y-1">
          {results.map(result => <li key={result.href}>
            <Link
              href={result.href}
              prefetch={false}
              onNavigate={() => {
                navigatedRef.current = true;
                dialogRef.current?.close();
                onNavigate();
              }}
              className="flex min-h-11 flex-col justify-center gap-0.5 rounded-lg px-3 py-2 text-sm transition-colors hover:bg-accent hover:text-accent-foreground"
            >
              <span className="break-words font-medium">{result.label}</span>
              <span className="break-words text-xs text-muted-foreground">{result.trail}</span>
            </Link>
          </li>)}
        </ul>
      </dialog>,
      document.body,
    )}
  </>;
}
