import { Input } from '@/components/ui/shadcn/input';
import { Select } from '@/components/ui/shadcn/select';
import { orderUnits, type OrderLine, type OrderPick } from '@/lib/stock/lpoOrderList';

const LABEL = 'block text-xs text-muted-foreground';

/** Quantity, unit and price of one item to order. Quantity and price can stay empty and be filled in on the draft, and follow the unit. */
export default function LpoOrderFields({ line, currency, onChange }: {
  line: OrderLine;
  currency: string;
  onChange: (next: Pick<OrderPick, 'uomId' | 'quantity' | 'price'>) => void;
}) {
  const units = orderUnits(line.material);
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      <label className={LABEL}>
        Quantity
        <Input type="number" min="0" step="any" inputMode="decimal" className="mt-1" value={line.quantity} onChange={(event) => onChange({ quantity: { value: event.target.value, uomId: line.uomId } })} />
      </label>
      <label className={LABEL}>
        Unit
        <Select
          className="mt-1"
          value={line.uomId}
          disabled={units.length < 2}
          title={units.length < 2 ? 'This material has no other unit' : undefined}
          onChange={(event) => onChange({ uomId: event.target.value })}
        >
          {units.map((unit) => <option key={unit.uomId} value={unit.uomId}>{unit.name}</option>)}
        </Select>
      </label>
      <label className={`${LABEL} col-span-2 sm:col-span-1`}>
        Price ({currency} / {line.unit})
        <Input type="number" min="0" step="any" inputMode="decimal" className="mt-1" value={line.price} onChange={(event) => onChange({ price: { value: event.target.value, uomId: line.uomId } })} />
      </label>
    </div>
  );
}
