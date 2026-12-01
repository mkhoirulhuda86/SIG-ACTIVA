export type ColumnFilters = Readonly<Record<string, string>>;
export const EMPTY_COLUMN_FILTERS: ColumnFilters = Object.freeze({});

export function normalizeColumnText(value: unknown): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('id-ID');
}

// Only evaluate active columns; multiple columns are ANDed.
export function matchesColumnFilters(filters: ColumnFilters, getValue: (column: string) => unknown): boolean {
  return Object.entries(filters).every(([column, query]) => {
    const needle = normalizeColumnText(query);
    if (!needle) return true;
    const value = getValue(column);
    const alternatives = Array.isArray(value) ? value : [value];
    return alternatives.some(v => normalizeColumnText(v ?? '-').includes(needle));
  });
}

// Resolve physical columns for headers containing colSpan/rowSpan.
export function logicalHeaderGrid<T extends { colSpan: number; rowSpan: number }>(rows: T[][]): T[][] {
  const grid: T[][] = rows.map(() => []);
  rows.forEach((cells, r) => {
    let index = 0;
    cells.forEach(cell => {
      while (grid[r][index]) index++;
      const span = Math.max(1, cell.colSpan);
      const height = cell.rowSpan === 0 ? rows.length - r : Math.max(1, cell.rowSpan);
      for (let y = r; y < Math.min(rows.length, r + height); y++) {
        for (let x = index; x < index + span; x++) grid[y][x] = cell;
      }
      index += span;
    });
  });
  return grid;
}
