export type BarChartItem = {
  id: string;
  label: string;
  value: number;
  displayValue: string;
};

const BAR = 'bg-teal-600/45 dark:bg-teal-400/50';

/** Bars with their name and value above. Without `max` the longest bar is the largest value. */
export function BarChartBars({ items, max }: { items: BarChartItem[]; max?: number }) {
  const full = max ?? Math.max(...items.map((item) => item.value), 0);
  return (
    <ul className="flex flex-col gap-2.5 text-[13px]">
      {items.map((item) => (
        <li key={item.id}>
          <div className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate text-foreground" title={item.label}>{item.label}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{item.displayValue}</span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
            <div
              className={`h-full rounded-full ${BAR}`}
              style={{ width: `${full > 0 && item.value > 0 ? Math.max(1, (item.value / full) * 100) : 0}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** One small column per day. */
export function DayColumns({ items }: { items: BarChartItem[] }) {
  const full = Math.max(...items.map((item) => item.value), 1);
  return (
    <ul className="flex items-end gap-1.5 text-center text-[11px] tabular-nums text-muted-foreground sm:gap-2">
      {items.map((item) => (
        <li key={item.id} className="min-w-0 max-w-14 flex-1">
          <span>{item.displayValue}</span>
          <div
            className={`mt-0.5 rounded-t ${BAR}`}
            style={{ height: `${Math.max(2, Math.round((item.value / full) * 40))}px` }}
            aria-hidden="true"
          />
          <span className="mt-1 block whitespace-nowrap">{item.label}</span>
        </li>
      ))}
    </ul>
  );
}
