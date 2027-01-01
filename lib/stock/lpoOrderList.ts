import { tradeUom } from '@/lib/materials/materialUnits';
import type { Material } from '@/store/hooks';

export type LpoSupplierOption = {
  supplierId: string;
  supplierName: string;
  lastAt: string;
  lastQuantity: number;
  /** Null is the material's base unit. */
  lastUnit: string | null;
  lastPrice: number;
  /** The last price for one base unit. */
  basePrice: number;
};

export type MaterialOrderStatus = {
  /** Still due on submitted LPOs, in the base unit, by material id. */
  onOrder: Record<string, { quantity: number; lpoNumbers: string[] }>;
  drafts: Array<{ id: string; supplierId: string; createdAt: string; materialIds: string[] }>;
};

export type OrderMaterial = Pick<
  Material,
  'id' | 'name' | 'unit' | 'currentStock' | 'reorderLevel' | 'unitCost' | 'salePrice' | 'materialUoms' | 'buyingUomId' | 'sellingUomId'
>;

/** A quantity or price and the unit it is for (empty is the base unit). It is kept as given, so changing the unit back brings it back exactly. */
export type OrderValue = { value: string | number; uomId: string };

/** A material picked on the low stock list. What the user has not set follows the suggestion. */
export type OrderPick = {
  material: OrderMaterial;
  supplier?: { id: string; name: string };
  /** The unit to order in, empty for the base unit. Not set is the unit it is bought in. */
  uomId?: string;
  quantity?: OrderValue;
  price?: OrderValue;
};

export type OrderLine = {
  material: OrderMaterial;
  supplier: { id: string; name: string } | null;
  uomId: string;
  unit: string;
  quantity: string;
  price: string;
};

function trimmed(value: number, decimals: number) {
  return String(Number(value.toFixed(decimals)));
}

type OrderUnit = { uomId: string; name: string; factor: number };

/** The units a material can be ordered in, its base unit first. */
export function orderUnits(material: OrderMaterial): OrderUnit[] {
  return [
    { uomId: '', name: material.unit, factor: 1 },
    ...(material.materialUoms ?? [])
      .filter((uom) => !uom.isBase && uom.factorToBase > 0)
      .map((uom) => ({ uomId: uom.id, name: uom.unitName, factor: uom.factorToBase })),
  ];
}

/** The chosen unit, else the unit it is bought in, else its base unit. */
export function orderUnit(material: OrderMaterial, uomId?: string): OrderUnit {
  const units = orderUnits(material);
  const buyingId = tradeUom(material, 'buying')?.id;
  return units.find((unit) => unit.uomId === uomId) ?? units.find((unit) => unit.uomId === buyingId) ?? units[0];
}

/** The same amount of goods, or the same price for them, in another unit. What the user typed stays as typed in its own unit. */
function valueIn(material: OrderMaterial, given: OrderValue, unit: OrderUnit, kind: 'quantity' | 'price'): string {
  const { value } = given;
  if (typeof value === 'string' && (given.uomId === unit.uomId || !(Number(value) > 0))) return value;
  const from = orderUnit(material, given.uomId).factor;
  const converted = kind === 'quantity' ? (Number(value) * from) / unit.factor : (Number(value) / from) * unit.factor;
  const text = trimmed(converted, kind === 'quantity' ? 3 : 4);
  // Too small to write in this unit: left empty for the user, not 0.
  return Number(value) > 0 && Number(text) === 0 ? '' : text;
}

/** Enough to bring the stock back to the reorder level, in whole packs when it is bought in packs. Empty when nothing is short. */
export function suggestedQuantity(material: OrderMaterial, unit = orderUnit(material)): string {
  const short = Number(material.reorderLevel ?? 0) - Number(material.currentStock);
  if (!(short > 0)) return '';
  const { uomId, factor } = unit;
  const quantity = uomId ? String(Math.ceil(short / factor - 1e-9)) : trimmed(short, 3);
  return Number(quantity) > 0 ? quantity : '';
}

/** The supplier's last price, else the material's cost, for the unit it is ordered in. */
export function suggestedPrice(material: OrderMaterial, option: LpoSupplierOption | undefined, unit = orderUnit(material)): string {
  const base = option?.basePrice ?? Number(material.unitCost ?? 0);
  return base > 0 ? trimmed(base * unit.factor, 4) : '';
}

/** A price paid in `unit` (null is the base unit). Undefined when the material no longer has that unit. */
export function priceForOrder(material: OrderMaterial, price: number, unit: string | null): OrderValue | undefined {
  const paidIn = unit?.trim() || material.unit;
  const paid = orderUnits(material).find((row) => row.name === paidIn);
  return paid && { value: price, uomId: paid.uomId };
}

/** Fills in what the user left: the latest supplier, the shortage and the last price. */
export function orderLine(pick: OrderPick, options: LpoSupplierOption[]): OrderLine {
  const { material } = pick;
  const latest = options[0];
  const supplier = pick.supplier ?? (latest ? { id: latest.supplierId, name: latest.supplierName } : null);
  const unit = orderUnit(material, pick.uomId);
  return {
    material,
    supplier,
    uomId: unit.uomId,
    unit: unit.name,
    quantity: pick.quantity ? valueIn(material, pick.quantity, unit, 'quantity') : suggestedQuantity(material, unit),
    price: pick.price
      ? valueIn(material, pick.price, unit, 'price')
      : suggestedPrice(material, options.find((option) => option.supplierId === supplier?.id), unit),
  };
}

/** One group for each supplier, which becomes one LPO, and the items that still need a supplier. */
export function groupBySupplier(lines: OrderLine[]) {
  const groups = new Map<string, { supplier: { id: string; name: string }; lines: OrderLine[] }>();
  const missing: OrderLine[] = [];
  for (const line of lines) {
    if (!line.supplier) {
      missing.push(line);
      continue;
    }
    const group = groups.get(line.supplier.id) ?? { supplier: line.supplier, lines: [] };
    group.lines.push(line);
    groups.set(line.supplier.id, group);
  }
  return { groups: [...groups.values()], missing };
}

/** The suppliers any of these items came from. The latest comes first. */
export function groupSupplierOptions(lines: OrderLine[], options: Record<string, LpoSupplierOption[]>) {
  const found = new Map<string, { supplierId: string; supplierName: string; lastAt: string; itemCount: number }>();
  for (const option of lines.flatMap((line) => options[line.material.id] ?? [])) {
    const seen = found.get(option.supplierId);
    found.set(option.supplierId, {
      supplierId: option.supplierId,
      supplierName: option.supplierName,
      lastAt: seen && seen.lastAt > option.lastAt ? seen.lastAt : option.lastAt,
      itemCount: (seen?.itemCount ?? 0) + 1,
    });
  }
  return [...found.values()].sort((left, right) => right.lastAt.localeCompare(left.lastAt));
}

/** What is wrong with a typed quantity or price, or null. Both can be left empty and filled in on the draft. */
export function orderLineProblem(line: Pick<OrderLine, 'quantity' | 'price'>): string | null {
  if (line.quantity.trim() && !(Number(line.quantity) > 0)) return 'Quantity must be above 0';
  if (line.price.trim() && !(Number(line.price) >= 0)) return 'Price cannot be negative';
  return null;
}
