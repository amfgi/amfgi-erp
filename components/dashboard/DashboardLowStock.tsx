import Link from 'next/link';

import { DashboardTip } from '@/components/dashboard/DashboardTip';
import { formatQuantity } from '@/lib/materials/materialProfile';

type LowStockItem = { id: string; name: string; unit: string; currentStock: number; reorderLevel: number };

const GRID = 'grid grid-cols-[minmax(0,1fr)_5.5rem_5.5rem] gap-x-3 sm:grid-cols-[minmax(0,1fr)_7rem_7rem]';

function stockNote(item: LowStockItem) {
  const short = item.reorderLevel - item.currentStock;
  const left = `${formatQuantity(item.currentStock)} ${item.unit} left`;
  return short > 0
    ? `${left}, ${formatQuantity(short)} ${item.unit} below its reorder level.`
    : `${left}, right at its reorder level.`;
}

export function DashboardLowStock({ items }: { items: LowStockItem[] }) {
  return (
    <div className="text-sm">
      <div className={`${GRID} py-1 text-xs text-muted-foreground`} aria-hidden="true">
        <span>Material</span>
        <span className="text-right">In stock</span>
        <span className="text-right">Reorder at</span>
      </div>
      <ul>
        {items.map((item) => (
          <li key={item.id} className="border-t border-(--border-soft)">
            <DashboardTip tip={{ action: `Click to open ${item.name}`, detail: `${stockNote(item)} See its movement and suppliers.` }}>
              <Link
                href={`/stock/materials/${item.id}`}
                className={`${GRID} group -mx-2 rounded px-2 py-1.5 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
              >
                <span className="truncate text-foreground group-hover:text-teal-700 dark:group-hover:text-teal-300/90">{item.name}</span>
                <span className="text-right font-medium tabular-nums text-amber-800 dark:text-amber-200/90">
                  <span className="sr-only">In stock </span>
                  {formatQuantity(item.currentStock)} {item.unit}
                </span>
                <span className="text-right tabular-nums text-muted-foreground">
                  <span className="sr-only">Reorder at </span>
                  {formatQuantity(item.reorderLevel)} {item.unit}
                </span>
              </Link>
            </DashboardTip>
          </li>
        ))}
      </ul>
    </div>
  );
}
