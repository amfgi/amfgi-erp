import { ArrowDownLeft, ArrowUpRight } from 'lucide-react';

import { Badge } from '@/components/ui/shadcn/badge';
import { cn } from '@/lib/utils';

export type MoneyDirection = 'PAYABLE' | 'RECEIVABLE';

/** Marks whether money comes in from a customer or goes out to a supplier. */
export default function MoneyDirectionBadge({ type, className }: { type: MoneyDirection; className?: string }) {
  const receivable = type === 'RECEIVABLE';
  const Icon = receivable ? ArrowDownLeft : ArrowUpRight;
  return (
    <Badge
      variant="outline"
      title={receivable ? 'Money coming in from a customer' : 'Money going out to a supplier'}
      className={cn(
        'gap-1 whitespace-nowrap',
        receivable
          ? 'border-emerald-600/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
          : 'border-amber-600/40 bg-amber-500/10 text-amber-700 dark:text-amber-400',
        className,
      )}
    >
      <Icon className="size-3.5" aria-hidden />
      {receivable ? 'Receivable' : 'Payable'}
    </Badge>
  );
}
