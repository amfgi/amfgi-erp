import { minimumAboveSalePrice } from '@/lib/materials/minimumPrice';
import { tradeUom, type NewPackingUnit } from '@/lib/materials/materialUnits';
import type { Material, MaterialCreateInput, MaterialUpdateInput } from '@/store/hooks';

export type MaterialFormState = {
  name: string;
  description: string;
  unit: string;
  category: string;
  warehouse: string;
  stockType: string;
  allowNegativeConsumption: boolean;
  externalItemName: string;
  ids: string;
  incomeAccountId: string;
  cogsAccountId: string;
  inventoryAccountId: string;
  /** Units of the packing it is bought and sold in. Empty is the base unit. */
  buyingUnitId: string;
  sellingUnitId: string;
  reorderLevel: string;
  unitCost: string;
  salePrice: string;
  minSalePrice: string;
  netWeight: string;
  grossWeight: string;
  dimension: string;
  openingStock: string;
  assemblyOutputQuantity: string;
  assemblyOverheadPercent: string;
  assemblyUseDynamicCost: boolean;
};

export type MaterialChanges = Record<string, { from: string | number | null; to: string | number | null }>;

export function materialFormState(material?: Material | null): MaterialFormState {
  const text = (value: string | number | null | undefined) => (value == null ? '' : String(value));
  return {
    name: text(material?.name),
    description: text(material?.description),
    unit: text(material?.unit),
    category: text(material?.category),
    warehouse: text(material?.warehouse),
    stockType: text(material?.stockType),
    allowNegativeConsumption: material?.allowNegativeConsumption ?? false,
    externalItemName: text(material?.externalItemName),
    ids: text(material?.ids),
    incomeAccountId: text(material?.incomeAccountId),
    cogsAccountId: text(material?.cogsAccountId),
    inventoryAccountId: text(material?.inventoryAccountId),
    buyingUnitId: text(material && tradeUom(material, 'buying')?.unitId),
    sellingUnitId: text(material && tradeUom(material, 'selling')?.unitId),
    reorderLevel: text(material?.reorderLevel),
    unitCost: text(material?.unitCost),
    salePrice: text(material?.salePrice),
    minSalePrice: text(material?.minSalePrice),
    netWeight: text(material?.netWeight),
    grossWeight: text(material?.grossWeight),
    dimension: text(material?.dimension),
    openingStock: '0',
    assemblyOutputQuantity: text(material?.assemblyOutputQuantity ?? 1),
    assemblyOverheadPercent: text(material?.assemblyOverheadPercent ?? 0),
    assemblyUseDynamicCost: material?.assemblyUseDynamicCost ?? true,
  };
}

const numberOrNull = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
};
const textOrNull = (value: string) => value.trim() || null;

export function isAssembly(form: Pick<MaterialFormState, 'stockType'>) {
  return form.stockType === 'Stock Assembly';
}

/** `saved` is the material before editing, null for a new one. */
export function materialFormError(form: MaterialFormState, saved: MaterialFormState | null): string | null {
  if (!form.name.trim()) return 'Item name is required';
  if (!form.unit.trim()) return 'Base unit is required';
  if (!form.stockType.trim()) return 'Stock type is required';
  // New materials need a warehouse. An older one saved without it can still be edited.
  if (!form.warehouse.trim() && (!saved || saved.warehouse.trim())) return 'Default warehouse is required';
  const assembly = isAssembly(form);
  if (!(assembly && form.assemblyUseDynamicCost) && !form.unitCost.trim()) return 'Unit cost is required';
  const numbers: Array<[string, string]> = [
    ['Unit cost', assembly && form.assemblyUseDynamicCost ? '' : form.unitCost],
    ['Sale price', form.salePrice],
    ['Minimum sale price', form.minSalePrice],
    ['Reorder level', form.reorderLevel],
    ['Net weight', form.netWeight],
    ['Gross weight', form.grossWeight],
    ['Opening stock', form.openingStock],
  ];
  for (const [label, value] of numbers) {
    if (value.trim() && !(Number(value) >= 0)) return `${label} cannot be negative`;
  }
  const minimumProblem = minimumAboveSalePrice({
    stockType: form.stockType,
    salePrice: numberOrNull(form.salePrice),
    minSalePrice: numberOrNull(form.minSalePrice),
  });
  if (minimumProblem) return minimumProblem;
  if (assembly && !(Number(form.assemblyOutputQuantity) > 0)) return 'Assembly output quantity must be greater than zero';
  if (assembly && !(Number(form.assemblyOverheadPercent) >= 0)) return 'Assembly overhead cannot be negative';
  if (form.incomeAccountId && form.incomeAccountId === form.cogsAccountId) {
    return 'Income and expense have to be different accounts.';
  }
  return null;
}

/** What gets saved. An emptied field is sent as null, so it is really cleared. */
export function materialFormPayload(form: MaterialFormState, calculatedUnitCost: number) {
  const assembly = isAssembly(form);
  const unitCost = assembly && form.assemblyUseDynamicCost ? calculatedUnitCost : numberOrNull(form.unitCost);
  return {
    name: form.name.trim(),
    description: textOrNull(form.description),
    unit: form.unit.trim(),
    category: textOrNull(form.category),
    warehouse: textOrNull(form.warehouse),
    stockType: form.stockType.trim(),
    allowNegativeConsumption: form.allowNegativeConsumption,
    externalItemName: textOrNull(form.externalItemName),
    ids: textOrNull(form.ids),
    buyingUnitId: form.buyingUnitId || null,
    sellingUnitId: form.sellingUnitId || null,
    reorderLevel: numberOrNull(form.reorderLevel),
    netWeight: numberOrNull(form.netWeight),
    grossWeight: numberOrNull(form.grossWeight),
    dimension: textOrNull(form.dimension),
    ...(unitCost == null ? {} : { unitCost }),
    salePrice: numberOrNull(form.salePrice),
    minSalePrice: numberOrNull(form.minSalePrice),
    assemblyOutputQuantity: Number(form.assemblyOutputQuantity) || 1,
    assemblyOverheadPercent: Number(form.assemblyOverheadPercent) || 0,
    assemblyUseDynamicCost: assembly ? form.assemblyUseDynamicCost : true,
    ...(form.incomeAccountId ? { incomeAccountId: form.incomeAccountId } : {}),
    ...(form.cogsAccountId ? { cogsAccountId: form.cogsAccountId } : {}),
    ...(form.inventoryAccountId ? { inventoryAccountId: form.inventoryAccountId } : {}),
  } satisfies MaterialUpdateInput;
}

/** The create route takes missing fields, not nulls. */
export function materialCreatePayload(form: MaterialFormState, calculatedUnitCost: number, packingUnits: NewPackingUnit[] = []): MaterialCreateInput {
  const filled = Object.fromEntries(
    Object.entries(materialFormPayload(form, calculatedUnitCost)).filter(([, value]) => value !== null),
  ) as MaterialCreateInput;
  return { ...filled, currentStock: numberOrNull(form.openingStock) ?? 0, ...(packingUnits.length > 0 ? { packingUnits } : {}) };
}

const LOGGED_FIELDS = [
  'name', 'description', 'unit', 'category', 'warehouse', 'stockType', 'externalItemName', 'ids',
  'reorderLevel', 'salePrice', 'minSalePrice', 'netWeight', 'grossWeight', 'dimension',
] as const;

/** Change log lines. Unit cost is left out: the price history already records it. */
export function materialFormChanges(
  before: MaterialFormState | null,
  after: MaterialFormState,
  accountLabel: (id: string) => string,
  unitName: (id: string) => string = String,
): MaterialChanges {
  const changes: MaterialChanges = {};
  const add = (key: string, from: string | number | null, to: string | number | null) => {
    if (from !== to) changes[key] = { from, to };
  };
  const numeric = new Set<string>(['reorderLevel', 'salePrice', 'minSalePrice', 'netWeight', 'grossWeight']);
  for (const field of LOGGED_FIELDS) {
    const read = numeric.has(field) ? numberOrNull : textOrNull;
    add(field, before ? read(before[field]) : null, read(after[field]));
  }
  // A new material that is bought and sold in its base unit has nothing to log here.
  if (before || after.buyingUnitId) add('buyingUnit', before && unitName(before.buyingUnitId), unitName(after.buyingUnitId));
  if (before || after.sellingUnitId) add('sellingUnit', before && unitName(before.sellingUnitId), unitName(after.sellingUnitId));
  const allowed = (value: boolean) => (value ? 'Allowed' : 'Blocked');
  add(
    'allowNegativeConsumption',
    before ? allowed(before.allowNegativeConsumption) : null,
    allowed(after.allowNegativeConsumption),
  );
  if (before) {
    const accounts = [
      ['incomeAccount', 'incomeAccountId'],
      ['cogsAccount', 'cogsAccountId'],
      ['inventoryAccount', 'inventoryAccountId'],
    ] as const;
    for (const [key, field] of accounts) {
      if (before[field] && after[field] && before[field] !== after[field]) {
        add(key, accountLabel(before[field]), accountLabel(after[field]));
      }
    }
  }
  return changes;
}
