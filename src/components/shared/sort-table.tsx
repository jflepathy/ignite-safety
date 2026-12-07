'use client';

import { Children, cloneElement, isValidElement, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';

/**
 * Drop-in replacement for <table> that makes every column header clickable
 * to sort the rows (click again to reverse). Rows are reordered by React (by
 * their keys), sorting by the text each cell shows: dates (dd/mm/yyyy),
 * amounts and numbers are compared as such, everything else alphabetically.
 * Lists still open in the order the page gives them (newest first).
 *
 * Usage: replace <table className="..."> … </table> with <SortTable className="..."> … </SortTable>.
 */

type Dir = 'asc' | 'desc';
const DATE = /^(\d{2})\/(\d{2})\/(\d{4})/;
const NUM = /^\(?-?\s*(?:[A-Z]{2,4}|Rs\.?|\$)?\s*-?[\d,]+(?:\.\d+)?\)?%?$/;

function keyOf(text: string): string | number | null {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!t || t === '—' || t === '-') return null;
  const d = DATE.exec(t);
  if (d) return Number(`${d[3]}${d[2]}${d[1]}`);
  if (NUM.test(t)) {
    const neg = /^\(|^-|\s-/.test(t);
    const n = Number(t.replace(/[^\d.]/g, ''));
    if (!Number.isNaN(n)) return neg ? -n : n;
  }
  return t.toLowerCase();
}
function cmp(a: string | number | null, b: string | number | null) {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true });
}

const isEmptyRow = (el: ReactElement) => {
  const cells = Children.toArray((el.props as any).children).filter(isValidElement) as ReactElement[];
  return cells.length === 1 && !!(cells[0].props as any).colSpan;
};

export default function SortTable({ className, children }: { className?: string; children: ReactNode }) {
  const [sort, setSort] = useState<{ col: number; dir: Dir } | null>(null);
  const [order, setOrder] = useState<string[] | null>(null);
  const tbodyRef = useRef<HTMLTableSectionElement>(null);
  const lastSig = useRef('');

  const parts = Children.toArray(children);
  const tbody = parts.find((p) => isValidElement(p) && p.type === 'tbody') as ReactElement | undefined;
  const rows = tbody ? (Children.toArray((tbody.props as any).children).filter(isValidElement) as ReactElement[]) : [];
  const dataRows = rows.filter((r) => r.type === 'tr' && !isEmptyRow(r));
  const otherRows = rows.filter((r) => !dataRows.includes(r));
  const sig = dataRows.map((r) => String(r.key)).join('|');

  function computeOrder(col: number, dir: Dir) {
    const body = tbodyRef.current;
    if (!body) return null;
    const vals = new Map<string, string | number | null>();
    for (const tr of Array.from(body.rows)) {
      const k = tr.dataset.sortKey;
      if (k) vals.set(k, keyOf(tr.cells[col]?.innerText ?? ''));
    }
    const keys = dataRows.map((r) => String(r.key));
    return keys
      .map((k, i) => [k, i] as const)
      .sort(([a, ai], [b, bi]) => {
        const va = vals.get(a) ?? null;
        const vb = vals.get(b) ?? null;
        if ((va === null) !== (vb === null)) return va === null ? 1 : -1; // blanks last
        const c = cmp(va, vb);
        return (dir === 'asc' ? c : -c) || ai - bi;
      })
      .map(([k]) => k);
  }

  // Re-apply the chosen sort when the rows change (e.g. a filter on the page).
  useLayoutEffect(() => {
    if (!sort || sig === lastSig.current) return;
    lastSig.current = sig;
    setOrder(computeOrder(sort.col, sort.dir));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, sort]);

  function click(col: number) {
    const next: { col: number; dir: Dir } = sort?.col === col ? { col, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { col, dir: 'asc' };
    setSort(next);
    lastSig.current = sig;
    setOrder(computeOrder(next.col, next.dir));
  }

  const byKey = new Map(dataRows.map((r) => [String(r.key), r]));
  const ordered = order ? [...order.filter((k) => byKey.has(k)).map((k) => byKey.get(k)!), ...dataRows.filter((r) => !order.includes(String(r.key)))] : dataRows;

  const rendered = parts.map((p) => {
    if (!isValidElement(p)) return p;
    if (p.type === 'thead') {
      const trs = Children.toArray((p.props as any).children).filter(isValidElement) as ReactElement[];
      return cloneElement(
        p,
        {},
        trs.map((tr, ti) => {
          const ths = Children.toArray((tr.props as any).children).filter(isValidElement) as ReactElement[];
          if (ti !== trs.length - 1) return tr;
          return cloneElement(
            tr,
            { key: tr.key ?? 'h' },
            ths.map((th, i) => {
              const label = (th.props as any).children;
              const hasLabel = label !== undefined && label !== null && label !== '' && label !== false;
              if (!hasLabel) return th;
              const active = sort?.col === i;
              return cloneElement(
                th,
                {
                  key: th.key ?? i,
                  onClick: () => click(i),
                  className: `${(th.props as any).className ?? ''} cursor-pointer select-none hover:text-ink-900 ${active ? 'text-ink-900' : ''}`,
                  'aria-sort': active ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : 'none',
                  title: 'Sort',
                },
                <>
                  {label}
                  <span className={`ml-1 text-[10px] ${active ? '' : 'opacity-30'}`}>{active ? (sort!.dir === 'asc' ? '▲' : '▼') : '↕'}</span>
                </>
              );
            })
          );
        })
      );
    }
    if (p === tbody) {
      return cloneElement(
        p as ReactElement<any>,
        { ref: tbodyRef },
        [...ordered.map((r) => cloneElement(r as ReactElement<any>, { 'data-sort-key': String(r.key) })), ...otherRows]
      );
    }
    return p;
  });

  return <table className={className}>{rendered}</table>;
}
