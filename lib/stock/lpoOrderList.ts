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

/** A material picked on the low stock list. What the user has not set follows the suggestion. */
export type OrderPick = {
  material: OrderMaterial;
  supplier?: { id: string; name: string };
  quantity?: string;
  price?: string;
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

/** The unit it is bought in, else its base unit. */
export function orderUnit(material: OrderMaterial): { uomId: string; name: string; factor: number } {
  const buying = tradeUom(material, 'buying');
  return buying && buying.factorToBase > 0
    ? { uomId: buying.id, name: buying.unitName, factor: buying.factorToBase }
    : { uomId: '', name: material.unit, factor: 1 };
}

/** Enough to bring the stock back to the reorder level, in whole packs when it is bought in packs. Empty when nothing is short. */
export function suggestedQuantity(material: OrderMaterial): string {
  const short = Number(material.reorderLevel ?? 0) - Number(material.currentStock);
  if (!(short > 0)) return '';
  const { uomId, factor } = orderUnit(material);
  const quantity = uomId ? String(Math.ceil(short / factor - 1e-9)) : trimmed(short, 3);
  return Number(quantity) > 0 ? quantity : '';
}

/** The supplier's last price, else the material's cost, for the unit it is ordered in. */
export function suggestedPrice(material: OrderMaterial, option: LpoSupplierOption | undefined): string {
  const base = option?.basePrice ?? Number(material.unitCost ?? 0);
  return base > 0 ? trimmed(base * orderUnit(material).factor, 4) : '';
}

/** A price paid in `unit` (null is the base unit), for the unit the material is ordered in now. */
export function priceForOrder(material: OrderMaterial, price: number, unit: string | null): string | undefined {
  const paidIn = unit?.trim() || material.unit;
  const ordered = orderUnit(material);
  if (paidIn === ordered.name) return trimmed(price, 4);
  const paidFactor = paidIn === material.unit ? 1 : material.materialUoms?.find((row) => row.unitName === paidIn)?.factorToBase;
  return paidFactor ? trimmed((price / paidFactor) * ordered.factor, 4) : undefined;
}

/** Fills in what the user left: the latest supplier, the shortage and the last price. */
export function orderLine(pick: OrderPick, options: LpoSupplierOption[]): OrderLine {
  const { material } = pick;
  const latest = options[0];
  const supplier = pick.supplier ?? (latest ? { id: latest.supplierId, name: latest.supplierName } : null);
  const unit = orderUnit(material);
  return {
    material,
    supplier,
    uomId: unit.uomId,
    unit: unit.name,
    quantity: pick.quantity ?? suggestedQuantity(material),
    price: pick.price ?? suggestedPrice(material, options.find((option) => option.supplierId === supplier?.id)),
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
