'use client';

import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';

import { cn } from '@/lib/utils';

const useBrowserLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/** Writes the column names on the cells, so a row can be read as a card. Finds the cell that names the row. */
function labelCells(table: HTMLTableElement) {
  const headRow = table.tHead?.rows[0];
  if (!headRow) return;
  const heads = [...headRow.cells];
  const labels = heads.map((head) => (head.hasAttribute('data-row-actions') ? '' : (head.textContent ?? '').trim()));

  const set = (cell: HTMLTableCellElement, name: string, value: string | null) => {
    if (cell.getAttribute(name) === value) return;
    if (value === null) cell.removeAttribute(name);
    else cell.setAttribute(name, value);
  };

  const chosen = heads.findIndex((head) => head.hasAttribute('data-list-title'));
  const title =
    chosen >= 0
      ? chosen
      : heads.findIndex((head) => !head.hasAttribute('data-row-actions') && !head.hasAttribute('data-list-aside'));

  const rows = [...table.tBodies, ...(table.tFoot ? [table.tFoot] : [])].flatMap((section) => [...section.rows]);
  for (const row of rows) {
    const cells = [...row.cells];
    if (cells.length !== heads.length) {
      // A heading, a message or a total: its cells can span several columns.
      let column = 0;
      for (const cell of cells) {
        set(cell, 'data-label', cell.colSpan > 1 ? null : labels[column] || null);
        column += cell.colSpan;
      }
      continue;
    }
    cells.forEach((cell, column) => {
      const role = column === title ? 'title' : heads[column].hasAttribute('data-list-aside') ? 'aside' : null;
      set(cell, 'data-list-cell', role);
      set(cell, 'data-label', role || !labels[column] ? null : labels[column]);
    });
  }
  heads.forEach((head, column) => set(head, 'data-list-cell', column === title ? 'title' : null));
}

/**
 * Box around the table of a list, so nobody has to scroll sideways to read it.
 * It follows the width of the list, not the screen, so an open sidebar counts too:
 * under 32rem every row is a card, and a table that is still too wide keeps its first column and its
 * buttons in view, with a scroll bar that stays at the bottom of the screen. The styles are in globals.css.
 *
 * The first column names the row. Put `data-list-title` on another heading when that one says it better, and
 * `data-list-aside` on the heading of a tick box or serial number column that stands in front of the name.
 */
export function ListTable({
  className,
  cards = true,
  children,
}: {
  className?: string;
  /** Turn off for a table with one or two short columns, which fits a phone as it is. */
  cards?: boolean;
  children: ReactNode;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);

  useBrowserLayoutEffect(() => {
    const box = boxRef.current;
    const scroller = scrollRef.current;
    const bar = barRef.current;
    if (!box || !scroller || !bar) return;

    const measure = () => {
      box.toggleAttribute('data-overflow', scroller.scrollWidth > scroller.clientWidth + 1);
      (bar.firstElementChild as HTMLElement).style.width = `${scroller.scrollWidth}px`;
      bar.scrollLeft = scroller.scrollLeft;
    };
    const label = () => {
      const table = scroller.querySelector('table');
      if (table) labelCells(table);
    };
    const fromBar = () => {
      scroller.scrollLeft = bar.scrollLeft;
    };
    const fromScroller = () => {
      bar.scrollLeft = scroller.scrollLeft;
    };

    label();
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(scroller);
    const observeTable = () => {
      const table = scroller.querySelector('table');
      if (table) sizes.observe(table);
    };
    observeTable();
    const content = new MutationObserver(() => {
      label();
      observeTable();
      measure();
    });
    content.observe(scroller, { childList: true, subtree: true });
    bar.addEventListener('scroll', fromBar, { passive: true });
    scroller.addEventListener('scroll', fromScroller, { passive: true });
    return () => {
      sizes.disconnect();
      content.disconnect();
      bar.removeEventListener('scroll', fromBar);
      scroller.removeEventListener('scroll', fromScroller);
    };
  }, []);

  return (
    <div ref={boxRef} data-list-table={cards ? 'cards' : 'table'} className="@container min-w-0">
      <div ref={scrollRef} className={cn('list-table-scroll relative overflow-x-auto', className)}>
        {children}
      </div>
      <div ref={barRef} className="list-table-bar" aria-hidden>
        <div />
      </div>
    </div>
  );
}

/**
 * The columns that have no room of their own, on small lines under the row's name.
 * Give the same columns the class `list-tuck` (lists of about 920px) or `list-tuck-wide` (about 1100px).
 */
export function TuckedCells({ items, wide }: { items: Array<{ label: string; value: ReactNode }>; wide?: boolean }) {
  return (
    <div className={cn('mt-1 flex-wrap gap-x-3 gap-y-0.5 text-xs font-normal text-muted-foreground', wide ? 'list-tucked-wide' : 'list-tucked')}>
      {items.map((item) => (
        <div key={item.label} className="flex items-baseline gap-1">
          <span>{item.label}:</span>
          <div>{item.value}</div>
        </div>
      ))}
    </div>
  );
}
