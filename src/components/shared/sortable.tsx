'use client';

import { useMemo, useState, type ReactNode } from 'react';

/**
 * Click-to-sort lists. Every list opens newest first; clicking a column
 * header sorts by it (click again to reverse).
 *
 *  - useSortable(): for client components that render their own rows.
 *  - <SortableTable>: for server pages: pass columns and rows (cells + sort values).
 */

export type SortValue = string | number | null | undefined;
type Dir = 'asc' | 'desc';

function compare(a: SortValue, b: SortValue) {
  const an = a == null || a === '';
  const bn = b == null || b === '';
  if (an && bn) return 0;
  if (an) return 1; // blanks always last
  if (bn) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

export function useSortable<T>(rows: T[], getters: Record<string, (r: T) => SortValue>, initial: { key: string; dir: Dir }) {
  const [sort, setSort] = useState(initial);
  const sorted = useMemo(() => {
    const get = getters[sort.key];
    if (!get) return rows;
    const out = rows.map((r, i) => [r, i] as const);
    out.sort(([a, ai], [b, bi]) => {
      const va = get(a);
      const vb = get(b);
      // Blanks stay at the bottom whichever way we sort.
      if ((va == null || va === '') !== (vb == null || vb === '')) return compare(va, vb);
      const c = compare(va, vb);
      return (sort.dir === 'asc' ? c : -c) || ai - bi;
    });
    return out.map(([r]) => r);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sort]);

  function header(key: string, label: ReactNode, className = '') {
    const active = sort.key === key;
    return (
      <th key={key} className={className} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button
          type="button"
          className={`inline-flex items-center gap-1 uppercase hover:text-ink-900 ${active ? 'text-ink-900' : ''} ${className.includes('text-right') ? 'flex-row-reverse' : ''}`}
          onClick={() => setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === initial.key ? initial.dir : 'asc' }))}
        >
          {label}
          <span className={`text-[10px] ${active ? '' : 'opacity-30'}`}>{active ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}</span>
        </button>
      </th>
    );
  }
  return { sorted, header, sort };
}

export type SortColumn = { label: ReactNode; className?: string; cellClassName?: string; sortable?: boolean };
export type SortRow = { key: string; cells: ReactNode[]; sort: SortValue[]; className?: string };

export default function SortableTable({
  columns,
  rows,
  defaultSort,
  empty = 'Nothing here yet.',
  headRowClassName = 'border-b border-slate-100 text-left text-xs uppercase text-slate-500',
  rowClassName = 'border-b border-slate-50 hover:bg-slate-50',
}: {
  columns: SortColumn[];
  rows: SortRow[];
  /** column index + direction; lists default to newest first */
  defaultSort: { col: number; dir: Dir };
  empty?: ReactNode;
  headRowClassName?: string;
  rowClassName?: string;
}) {
  const getters = useMemo(() => Object.fromEntries(columns.map((_, i) => [String(i), (r: SortRow) => r.sort[i]])), [columns]);
  const { sorted, header } = useSortable(rows, getters, { key: String(defaultSort.col), dir: defaultSort.dir });
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className={headRowClassName}>
          {columns.map((c, i) =>
            c.sortable === false ? (
              <th key={i} className={c.className ?? 'px-4 py-3'}>
                {c.label}
              </th>
            ) : (
              header(String(i), c.label, c.className ?? 'px-4 py-3')
            )
          )}
        </tr>
      </thead>
      <tbody>
        {sorted.map((r) => (
          <tr key={r.key} className={r.className ?? rowClassName}>
            {r.cells.map((cell, i) => (
              <td key={i} className={columns[i]?.cellClassName ?? 'px-4 py-3'}>
                {cell}
              </td>
            ))}
          </tr>
        ))}
        {rows.length === 0 && (
          <tr>
            <td colSpan={columns.length} className="px-4 py-10 text-center text-slate-400">
              {empty}
            </td>
          </tr>
        )}
      </tbody>
    </table>
  );
}
