'use client';

import { useDeferredValue, useState } from 'react';
import { Search } from 'lucide-react';

import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { useCompanyCurrency } from '@/lib/money/useCompanyCurrency';
import type { LpoSupplierOption } from '@/lib/stock/lpoOrderList';
import { formatDate } from '@/lib/utils/formatters';
import { useGetSuppliersPageQuery } from '@/store/hooks';

type SupplierChoice = { id: string; name: string };
export type EarlierSupplier = SupplierChoice & { detail: React.ReactNode };

const LIST_SIZE = 50;
/** How many earlier suppliers show before the user searches. */
const RECENT_COUNT = 2;
const HEADING = 'px-3 pb-1 pt-3 text-xs font-medium uppercase tracking-wide text-muted-foreground';

function SupplierRow({ supplier, detail, note, onChoose }: {
  supplier: SupplierChoice;
  detail?: React.ReactNode;
  note?: string;
  onChoose: (supplier: SupplierChoice) => void;
}) {
  return (
    <li>
      <button
        type="button"
        className="block w-full cursor-pointer px-3 py-2.5 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
        onClick={() => onChoose({ id: supplier.id, name: supplier.name })}
      >
        <span className="block break-words font-medium text-foreground">{supplier.name}</span>
        {detail ? <span className="block text-xs tabular-nums text-muted-foreground">{detail}</span> : null}
        {note ? <span className="block text-xs text-emerald-700 dark:text-emerald-300">{note}</span> : null}
      </button>
    </li>
  );
}

/** One item's last purchase from a supplier: date, quantity and price. */
function LastPurchase({ option, unit }: { option: LpoSupplierOption; unit: string }) {
  const currency = useCompanyCurrency();
  const lastUnit = option.lastUnit?.trim() || unit;
  return (
    <>
      {formatDate(option.lastAt)} · {option.lastQuantity.toLocaleString('en-US', { maximumFractionDigits: 3 })} {lastUnit} ·{' '}
      <span className="font-semibold text-foreground">
        {currency} {option.lastPrice.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
      </span>{' '}
      / {lastUnit}
    </>
  );
}

/** The earlier suppliers of one item, for the picker. `unit` is its base unit, for a purchase without a unit of its own. */
export function itemSupplierChoices(options: LpoSupplierOption[], unit: string): EarlierSupplier[] {
  return options.map((option) => ({ id: option.supplierId, name: option.supplierName, detail: <LastPurchase option={option} unit={unit} /> }));
}

/**
 * Picks who to buy from, with one click. It opens with the last suppliers only; a search finds all of them.
 * Each supplier is listed once, and the one that is chosen now is not listed.
 */
export default function LpoSupplierPicker({ title, hint, earlier, currentId, noteFor, onChoose, onCancel }: {
  /** What the choice is for. */
  title: string;
  hint?: string;
  /** Latest first. */
  earlier: EarlierSupplier[];
  currentId?: string;
  /** A line under a supplier's name, such as what choosing it leads to. */
  noteFor?: (supplierId: string) => string | undefined;
  onChoose: (supplier: SupplierChoice) => void;
  /** Without it there is nothing to go back to, so there is no Cancel. */
  onCancel?: () => void;
}) {
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search.trim());
  const searching = search.trim() !== '' && deferredSearch !== '';
  const { currentData: data, isError } = useGetSuppliersPageQuery({ limit: LIST_SIZE, offset: 0, search: deferredSearch }, { skip: !searching });
  const notCurrent = earlier.filter((supplier) => supplier.id !== currentId);
  const before = searching
    ? notCurrent.filter((supplier) => supplier.name.toLowerCase().includes(deferredSearch.toLowerCase()))
    : notCurrent.slice(0, RECENT_COUNT);
  const others = (searching ? data?.items ?? [] : []).filter(
    (supplier) => supplier.isActive && supplier.id !== currentId && !earlier.some((row) => row.id === supplier.id),
  );

  return (
    <div className="rounded-lg border border-border bg-popover">
      <div className="space-y-3 border-b border-border p-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="break-words text-sm font-semibold text-foreground">{title}</p>
            {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
          </div>
          {onCancel ? <Button type="button" variant="ghost" size="sm" className="h-7 shrink-0 px-2" onClick={onCancel}>Cancel</Button> : null}
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" aria-label="Search supplier" placeholder="Search all suppliers…" value={search} onChange={(event) => setSearch(event.target.value)} />
        </div>
      </div>
      <div className="max-h-72 overflow-y-auto pb-1">
        {before.length > 0 ? (
          <section aria-label="Earlier suppliers">
            <h4 className={HEADING}>{searching ? 'Bought from before' : 'Last suppliers'}</h4>
            <ul className="divide-y divide-border">
              {before.map((supplier) => (
                <SupplierRow key={supplier.id} supplier={supplier} detail={supplier.detail} note={noteFor?.(supplier.id)} onChoose={onChoose} />
              ))}
            </ul>
          </section>
        ) : null}
        {others.length > 0 ? (
          <section aria-label="Other suppliers">
            <h4 className={HEADING}>{earlier.length > 0 ? 'Other suppliers' : 'All suppliers'}</h4>
            <ul className="divide-y divide-border">
              {others.map((supplier) => (
                <SupplierRow key={supplier.id} supplier={supplier} note={noteFor?.(supplier.id)} onChoose={onChoose} />
              ))}
            </ul>
          </section>
        ) : null}
        {!searching ? (
          <p className="px-3 py-3 text-xs text-muted-foreground">
            {before.length > 0 ? 'For any other supplier, type the name above.' : 'Type a name above to find a supplier.'}
          </p>
        ) : isError || others.length + before.length === 0 ? (
          <p className="px-3 py-3 text-sm text-muted-foreground">
            {isError ? 'Could not load the other suppliers.' : !data ? 'Searching…' : 'No supplier found.'}
          </p>
        ) : null}
        {searching && (data?.total ?? 0) > LIST_SIZE ? <p className="px-3 py-2 text-xs text-muted-foreground">There are more. Type more of the name.</p> : null}
      </div>
    </div>
  );
}
