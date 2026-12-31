import { Input } from '@/components/ui/shadcn/input';
import type { OrderLine } from '@/lib/stock/lpoOrderList';

const LABEL = 'block text-xs text-muted-foreground';

/** Quantity and price of one item to order. Both can stay empty and be filled in on the draft. */
export default function LpoOrderFields({ line, currency, onQuantity, onPrice }: {
  line: OrderLine;
  currency: string;
  onQuantity: (value: string) => void;
  onPrice: (value: string) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <label className={LABEL}>
        Quantity ({line.unit})
        <Input type="number" min="0" step="any" inputMode="decimal" className="mt-1" value={line.quantity} onChange={(event) => onQuantity(event.target.value)} />
      </label>
      <label className={LABEL}>
        Price ({currency} / {line.unit})
        <Input type="number" min="0" step="any" inputMode="decimal" className="mt-1" value={line.price} onChange={(event) => onPrice(event.target.value)} />
      </label>
    </div>
  );
}
