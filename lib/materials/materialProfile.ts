import type { Material } from '@/store/hooks';

export type MaterialStoredFile = { url: string; fileName: string; mimeType: string };

export function normalizeStoredFiles(value: unknown): MaterialStoredFile[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const row = entry as Record<string, unknown>;
    const url = typeof row.url === 'string' ? row.url.trim() : '';
    const fileName = typeof row.fileName === 'string' ? row.fileName.trim() : '';
    const mimeType = typeof row.mimeType === 'string' ? row.mimeType.trim() : '';
    return url && fileName && mimeType ? [{ url, fileName, mimeType }] : [];
  });
}

export function formatQuantity(value: number | null | undefined) {
  if (value == null) return '—';
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 }).format(value);
}

/** Two decimals, or up to four when the price needs them. */
export function formatUnitPrice(value: number, currencyCode: string) {
  return `${currencyCode} ${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
}

export function formatAmount(value: number, currencyCode: string) {
  return `${currencyCode} ${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

type StockFields = Pick<Material, 'currentStock' | 'reorderLevel'>;

export function materialStockState(material: StockFields): 'low' | 'empty' | 'negative' | 'ok' {
  if (material.currentStock < 0) return 'negative';
  if (typeof material.reorderLevel === 'number' && material.currentStock <= material.reorderLevel) return 'low';
  return material.currentStock === 0 ? 'empty' : 'ok';
}

/** Average cost of the stock on hand. Differs from the unit cost while older batches are still in stock. */
export function averageStockCost(material: Pick<Material, 'currentStock' | 'stockValue'>): number | null {
  if (!material.stockValue || material.currentStock <= 0) return null;
  return material.stockValue / material.currentStock;
}

export function warehousesWithStock(material: Pick<Material, 'materialWarehouseStocks'>) {
  return (material.materialWarehouseStocks ?? [])
    .filter((row) => row.currentStock !== 0)
    .sort((left, right) => right.currentStock - left.currentStock);
}

/** Optional fields nobody has filled in, named on one line instead of shown as empty rows. */
export function missingMaterialFields(material: Material): string[] {
  const missing: string[] = [];
  if (!material.category?.trim()) missing.push('category');
  if (!material.description?.trim()) missing.push('description');
  if (!material.externalItemName?.trim()) missing.push('external name');
  if (!material.ids?.trim()) missing.push('IDs');
  if (material.reorderLevel == null) missing.push('reorder level');
  if (!(material.materialUoms ?? []).some((row) => !row.isBase)) missing.push('packing units');
  if (material.netWeight == null && material.grossWeight == null) missing.push('weight');
  if (!material.dimension?.trim()) missing.push('dimension');
  return missing;
}

const CHANGE_LABELS: Record<string, string> = {
  name: 'Name',
  description: 'Description',
  unit: 'Base unit',
  category: 'Category',
  warehouse: 'Default warehouse',
  stockType: 'Stock type',
  allowNegativeConsumption: 'Negative stock',
  externalItemName: 'External name',
  ids: 'IDs',
  reorderLevel: 'Reorder level',
  salePrice: 'Sale price',
  minSalePrice: 'Minimum sale price',
  buyingUnit: 'Buying unit',
  sellingUnit: 'Selling unit',
  netWeight: 'Net weight',
  grossWeight: 'Gross weight',
  dimension: 'Dimension',
  imageUrl: 'Main photo',
  photoGallery: 'Photos',
  documentFiles: 'Documents',
  incomeAccount: 'Income account',
  cogsAccount: 'Expense account',
  inventoryAccount: 'Inventory asset account',
};

export function materialChangeLabel(key: string) {
  return CHANGE_LABELS[key] ?? key;
}

export function materialChangeValue(key: string, value: unknown) {
  if (value == null || value === '' || value === '(empty)') return 'empty';
  if (key === 'imageUrl') return 'photo';
  if (key === 'photoGallery' || key === 'documentFiles') return `${String(value)} file${Number(value) === 1 ? '' : 's'}`;
  return String(value);
}

export function extractApiErrorMessage(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) return error.message;
  const message = (error as { data?: { error?: unknown } } | null)?.data?.error;
  return typeof message === 'string' && message ? message : fallback;
}
