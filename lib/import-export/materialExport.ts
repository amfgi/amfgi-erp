import type { Material } from '@/store/api/endpoints/materials';

type Cell = string | number | boolean;

export type ExportMaterial = Pick<
  Material,
  | 'id' | 'name' | 'description' | 'unit' | 'stockType' | 'category' | 'categoryId' | 'warehouse' | 'warehouseId'
  | 'allowNegativeConsumption' | 'assemblyUseDynamicCost' | 'externalItemName' | 'ids' | 'unitCost' | 'salePrice'
  | 'minSalePrice' | 'reorderLevel' | 'currentStock'
>;

/** Stock of every material in every warehouse, for the low stock file. */
export type WarehouseStock = {
  warehouses: Array<{ id: string; name: string }>;
  qtyByMaterial: Map<string, Record<string, number>>;
};

export type MaterialExportColumn = {
  key: string;
  label: string;
  /** Left out for someone who may not see the material cost. */
  cost?: boolean;
  /** Needs the stock by warehouse. */
  stock?: boolean;
  value: (material: ExportMaterial, stock: WarehouseStock) => Cell;
};

const totalStock = (material: ExportMaterial, stock: WarehouseStock) => {
  const row = stock.qtyByMaterial.get(material.id) ?? {};
  return Number(stock.warehouses.reduce((sum, warehouse) => sum + Number(row[warehouse.id] ?? 0), 0).toFixed(3));
};

const ID: MaterialExportColumn = { key: 'materialId', label: 'Material ID', value: (row) => row.id };
const NAME: MaterialExportColumn = { key: 'itemName', label: 'Item Name', value: (row) => row.name };
const DESCRIPTION: MaterialExportColumn = { key: 'description', label: 'Description', value: (row) => row.description || '' };
const UNIT: MaterialExportColumn = { key: 'unit', label: 'Unit', value: (row) => row.unit };
const REORDER: MaterialExportColumn = { key: 'reorderLevel', label: 'Reorder Level', value: (row) => row.reorderLevel ?? '' };
const PRICES: MaterialExportColumn[] = [
  { key: 'unitCost', label: 'Unit Cost', cost: true, value: (row) => row.unitCost ?? '' },
  { key: 'salePrice', label: 'Sale Price', value: (row) => row.salePrice ?? '' },
  { key: 'minSalePrice', label: 'Minimum Sale Price', value: (row) => row.minSalePrice ?? '' },
];

/** Becomes one column for each warehouse in the file. */
export const WAREHOUSE_STOCK_COLUMN = 'warehouseStock';

const MATERIAL_COLUMNS: MaterialExportColumn[] = [
  ID,
  NAME,
  DESCRIPTION,
  UNIT,
  { key: 'stockType', label: 'Stock Type', value: (row) => row.stockType },
  { key: 'category', label: 'Category', value: (row) => row.category || '' },
  { key: 'categoryId', label: 'Category ID', value: (row) => row.categoryId || '' },
  { key: 'warehouse', label: 'Warehouse', value: (row) => row.warehouse || '' },
  { key: 'warehouseId', label: 'Warehouse ID', value: (row) => row.warehouseId || '' },
  { key: 'allowNegativeConsumption', label: 'Allow Negative Consumption', value: (row) => row.allowNegativeConsumption },
  { key: 'assemblyUseDynamicCost', label: 'Assembly Use Dynamic Cost', value: (row) => row.assemblyUseDynamicCost ?? true },
  { key: 'externalItemName', label: 'External Item Name', value: (row) => row.externalItemName || '' },
  { key: 'ids', label: 'IDs', value: (row) => row.ids || '' },
  ...PRICES,
  REORDER,
  { key: 'openingStock', label: 'Opening Stock', value: (row) => row.currentStock },
];

const LOW_STOCK_COLUMNS: MaterialExportColumn[] = [
  ID,
  NAME,
  DESCRIPTION,
  UNIT,
  { key: 'stockType', label: 'Stock type', value: (row) => row.stockType },
  { key: WAREHOUSE_STOCK_COLUMN, label: 'Quantity by warehouse', stock: true, value: () => '' },
  { key: 'totalQuantity', label: 'Total Quantity', stock: true, value: totalStock },
  ...PRICES,
  REORDER,
];

/** The columns this user may put in the file. */
export function materialExportColumns(options: { lowStock: boolean; showCost: boolean }): MaterialExportColumn[] {
  return (options.lowStock ? LOW_STOCK_COLUMNS : MATERIAL_COLUMNS).filter((column) => options.showCost || !column.cost);
}

function warehouseColumns(stock: WarehouseStock): MaterialExportColumn[] {
  const used = new Map<string, number>();
  return stock.warehouses.map((warehouse) => {
    const seen = used.get(warehouse.name) ?? 0;
    used.set(warehouse.name, seen + 1);
    return {
      key: warehouse.id,
      label: seen === 0 ? warehouse.name : `${warehouse.name} (${seen + 1})`,
      value: (row) => Number(stock.qtyByMaterial.get(row.id)?.[warehouse.id] ?? 0),
    };
  });
}

/** Header row and one row for each material. */
export function materialExportSheet(
  materials: ExportMaterial[],
  columns: MaterialExportColumn[],
  stock: WarehouseStock = { warehouses: [], qtyByMaterial: new Map() },
): Cell[][] {
  const inFile = columns.flatMap((column) => (column.key === WAREHOUSE_STOCK_COLUMN ? warehouseColumns(stock) : [column]));
  return [inFile.map((column) => column.label), ...materials.map((row) => inFile.map((column) => column.value(row, stock)))];
}
