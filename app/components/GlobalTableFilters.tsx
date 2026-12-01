'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePathname } from 'next/navigation';
import TableColumnFilter from './TableColumnFilter';
import { matchesColumnFilters, logicalHeaderGrid } from '@/lib/table-column-filter';

const UI = '[data-sig-global-filter-ui]';
const HIDDEN = 'data-sig-filter-hidden';
const CONTROL = 'button, a, input, select, textarea, [role="button"], [role="separator"], ' + UI;

type Column = { index: number; label: string; cell: HTMLTableCellElement };
type Entry = Column & { id: number; host: HTMLSpanElement; dispose: () => void };
type TableState = { table: HTMLTableElement; entries: Entry[]; filters: Record<string, string>; status: HTMLDivElement; statusText: HTMLSpanElement; hiddenRows: Set<HTMLTableRowElement> };
type View = { entry: Entry; value: string; change: (value: string) => void };

// Only read the cell itself, not the text of filter controls or nested tables.
function cellText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
  if (!(node instanceof Element) || node.matches(UI + ', table, svg, script, style')) return '';
  if (node instanceof HTMLInputElement) return node.type === 'checkbox' || node.type === 'radio' ? '' : node.value;
  if (node instanceof HTMLSelectElement) return node.selectedOptions[0]?.textContent ?? node.value;
  if (node instanceof HTMLTextAreaElement) return node.value;
  return Array.from(node.childNodes, cellText).join(' ');
}

function normalizedLabel(cell: HTMLTableCellElement) {
  return cellText(cell).replace(/\s+/g, ' ').replace(/\s*[↑↓▲▼]\s*$/, '').trim();
}

// Logical column indices for multi-row/colspan headers. Only leaf columns
// (one physical data column) get search controls.
function getColumns(table: HTMLTableElement): Column[] {
  const grid = logicalHeaderGrid(Array.from(table.tHead?.rows ?? [], row => Array.from(row.cells)));
  const width = Math.max(0, ...grid.map(row => row.length));
  const columns: Column[] = [];
  for (let index = 0; index < width; index++) {
    const cells = Array.from(new Set(grid.map(row => row[index]).filter(Boolean)));
    const cell = [...cells].reverse().find(c => c.colSpan === 1 && normalizedLabel(c));
    if (!cell) continue;
    const label = normalizedLabel(cell);
    if (!label || /^(aksi|action[s]?|actions?\s*\/\s*aksi|no\.?|#|select|pilih|expand)$/i.test(label) || cell.querySelector('input[type="checkbox"]')) continue;
    const parent = cells.filter(c => c !== cell && c.colSpan > 1).map(normalizedLabel).filter(Boolean).join(' / ');
    columns.push({ index, cell, label: parent ? parent + ' / ' + label : label });
  }
  return columns;
}
function ownRows(table: HTMLTableElement) {
  return Array.from(table.tBodies).flatMap(body => Array.from(body.rows));
}
function getWidth(table: HTMLTableElement) {
  return Math.max(0, ...logicalHeaderGrid(Array.from(table.tHead?.rows ?? [], row => Array.from(row.cells))).map(row => row.length));
}
function hasOwnCheckbox(table: HTMLTableElement) {
  return Array.from(table.querySelectorAll('input[type="checkbox"], [role="checkbox"]')).some(el => el.closest('table') === table);
}
function rowValues(row: HTMLTableRowElement, width: number) {
  const cells = Array.from(row.cells);
  if (cells.length !== width || cells.some(cell => cell.colSpan !== 1 || cell.rowSpan !== 1)) return null;
  return cells;
}
function searchValues(cell: HTMLTableCellElement | undefined): string[] {
  if (!cell) return [];
  const value = cellText(cell).replace(/\s+/g, ' ').trim();
  const values = [value];
  // Match unformatted IDR input too, without changing the displayed value.
  if (/^(?:Rp\s*)?[+-]?\d{1,3}(?:\.\d{3})+(?:,\d+)?$/i.test(value)) {
    values.push(value.replace(/^Rp\s*/i, '').replace(/\./g, '').replace(',', '.'));
  }
  return values;
}
function isAggregate(row: HTMLTableRowElement) {
  const first = Array.from(row.cells).slice(0, 2).map(cellText).join(' ').trim();
  return row.hasAttribute('data-sig-filter-summary') || /^(?:grand\s+total|sub\s*total|total)(?:\s|$)/i.test(first);
}

/**
 * Global view-only adapter for semantic tables without data-level integration.
 * Never change underlying rows, totals, exports, or server-side pagination.
 * Tables with selection controls or rowspan bodies require a data-level adapter.
 */
export default function GlobalTableFilters() {
  const pathname = usePathname();
  const [views, setViews] = useState<View[]>([]);
  useEffect(() => {
    const tables = new Map<HTMLTableElement, TableState>();
    let serial = 0;
    let frame = 0;
    let stopped = false;

    function clearRows(state: TableState) {
      state.hiddenRows.forEach(row => row.removeAttribute(HIDDEN));
      state.hiddenRows.clear();
    }
    function apply(state: TableState) {
      const active = Object.values(state.filters).some(value => value.trim());
      if (!active) {
        clearRows(state);
        state.status.hidden = true;
        return;
      }
      const width = getWidth(state.table);
      const nextHidden = new Set<HTMLTableRowElement>();
      let count = 0, matched = 0;
      ownRows(state.table).forEach(row => {
        const cells = rowValues(row, width);
        // Preserve structural and total rows; they keep their original scope.
        if (!cells || isAggregate(row)) return;
        count++;
        if (matchesColumnFilters(state.filters, key => searchValues(cells[Number(key)]))) matched++;
        else nextHidden.add(row);
      });
      state.hiddenRows.forEach(row => { if (!nextHidden.has(row)) row.removeAttribute(HIDDEN); });
      nextHidden.forEach(row => { if (!state.hiddenRows.has(row)) row.setAttribute(HIDDEN, 'true'); });
      state.hiddenRows = nextHidden;
      const message = 'Filter tampilan: ' + matched + '/' + count + ' baris dimuat. Total, export dan pagination tetap mengikuti filter utama.';
      if (state.statusText.textContent !== message) state.statusText.textContent = message;
      state.status.hidden = false;
      if (state.table.parentNode && state.status.parentNode !== state.table.parentNode) state.table.parentNode.insertBefore(state.status, state.table);
    }
    function publish() {
      if (stopped) return;
      setViews(Array.from(tables.values()).flatMap(state => state.entries.map(entry => ({
        entry,
        value: state.filters[String(entry.index)] ?? '',
        change: (value: string) => {
          if (value) state.filters[String(entry.index)] = value;
          else delete state.filters[String(entry.index)];
          apply(state);
          publish();
        },
      }))));
    }
    function createState(table: HTMLTableElement): TableState {
      const status = document.createElement('div');
      status.className = 'sig-global-filter-status';
      status.setAttribute('data-sig-global-filter-ui', '');
      status.hidden = true;
      const statusText = document.createElement('span');
      statusText.setAttribute('role', 'status');
      const reset = document.createElement('button');
      reset.type = 'button'; reset.textContent = 'Reset filter';
      reset.className = 'sig-global-filter-reset';
      status.append(statusText, reset);
      const state: TableState = { table, entries: [], filters: {}, status, statusText, hiddenRows: new Set() };
      reset.addEventListener('click', () => { state.filters = {}; apply(state); publish(); });
      return state;
    }
    function createEntry(column: Column): Entry {
      const host = document.createElement('span');
      host.className = 'sig-global-filter-host';
      host.setAttribute('data-sig-global-filter-ui', '');
      column.cell.appendChild(host);
      const activate = (event: MouseEvent) => {
        const target = event.target;
        if (!(target instanceof Element) || target.closest(CONTROL)) return;
        // Existing sortable/action headers retain their original click action.
        if (column.cell.hasAttribute('aria-sort') || column.cell.classList.contains('cursor-pointer') ||
            Array.from(column.cell.querySelectorAll('button,a')).some(el => !el.closest(UI))) return;
        host.querySelector<HTMLButtonElement>('button')?.click();
      };
      column.cell.addEventListener('click', activate);
      return { ...column, id: ++serial, host, dispose: () => { column.cell.removeEventListener('click', activate); host.remove(); } };
    }
    function remove(state: TableState) {
      clearRows(state);
      state.entries.forEach(entry => entry.dispose());
      state.status.remove();
      tables.delete(state.table);
    }
    function sync() {
      frame = 0;
      if (stopped) return;
      let changed = false;
      for (const [table, state] of tables) {
        if (!table.isConnected) { remove(state); changed = true; }
      }
      document.querySelectorAll<HTMLTableElement>('table').forEach(table => {
        const existing = tables.get(table);
        const native = table.hasAttribute('data-sig-no-column-filter') || table.hasAttribute('data-sig-native-filter') ||
          Array.from(table.tHead?.querySelectorAll('.sig-column-filter') ?? []).some(el => !el.closest(UI));
        if (native || !table.tHead || hasOwnCheckbox(table) || ownRows(table).some(row => Array.from(row.cells).some(cell => cell.rowSpan !== 1))) {
          if (existing) { remove(existing); changed = true; }
          return;
        }
        const columns = getColumns(table);
        if (!columns.length) { if (existing) { remove(existing); changed = true; } return; }
        const state = existing ?? createState(table);
        if (!existing) { tables.set(table, state); changed = true; }
        const stable = columns.length === state.entries.length && columns.every((col, i) =>
          col.index === state.entries[i].index && col.cell === state.entries[i].cell &&
          col.label === state.entries[i].label && state.entries[i].host.parentNode === col.cell);
        if (!stable) {
          // Preserve query only when the same logical column still exists.
          const retained: Record<string, string> = {};
          columns.forEach(col => {
            if (state.entries.some(old => old.index === col.index && old.label === col.label) && state.filters[String(col.index)]) retained[String(col.index)] = state.filters[String(col.index)];
          });
          state.entries.forEach(entry => entry.dispose());
          state.entries = columns.map(createEntry);
          state.filters = retained;
          changed = true;
        }
        apply(state);
      });
      if (changed) publish();
    }
    const isInternal = (node: Node) => {
      const element = node instanceof Element ? node : node.parentElement;
      return !!element?.closest(UI);
    };
    const observer = new MutationObserver(records => {
      const relevant = (node: Node) => {
        const element = node instanceof Element ? node : node.parentElement;
        return !!element && !isInternal(node) && (!!element.closest('table') || !!element.querySelector('table'));
      };
      if (!records.some(record => !isInternal(record.target) &&
        (record.type === 'characterData' ? relevant(record.target) :
          Array.from(record.addedNodes).concat(Array.from(record.removedNodes)).some(node => !isInternal(node)) &&
          (relevant(record.target) || Array.from(record.addedNodes).concat(Array.from(record.removedNodes)).some(relevant))))) return;
      if (!frame) frame = requestAnimationFrame(sync);
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    sync();
    return () => {
      stopped = true; observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
      Array.from(tables.values()).forEach(remove);
      setViews([]);
    };
  }, [pathname]);

  return <>{views.map(({ entry, value, change }) => createPortal(
    <TableColumnFilter label={entry.label} value={value} onChange={change} iconOnly />,
    entry.host, String(entry.id),
  ))}</>;
}
