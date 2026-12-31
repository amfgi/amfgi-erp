/**
 * Column headers understood by the material Excel import.
 * Kept free of server-only imports so the import modal can use it in the browser.
 */

export type MaterialHeaderKind =
  | 'materialId'
  | 'itemName'
  | 'description'
  | 'unit'
  | 'stockType'
  | 'category'
  | 'categoryId'
  | 'warehouse'
  | 'warehouseId'
  | 'allowNegativeConsumption'
  | 'assemblyUseDynamicCost'
  | 'externalItemName'
  | 'ids'
  | 'unitCost'
  | 'salePrice'
  | 'minSalePrice'
  | 'reorderLevel'
  | 'openingStock'
  | 'ignore';

export type MaterialFieldKind = Exclude<MaterialHeaderKind, 'ignore'>;

export const MATERIAL_HEADER_KINDS: Record<string, MaterialHeaderKind> = {
  'material id': 'materialId',
  'item name': 'itemName',
  description: 'description',
  unit: 'unit',
  'stock type': 'stockType',
  category: 'category',
  'category id': 'categoryId',
  warehouse: 'warehouse',
  'warehouse id': 'warehouseId',
  'allow negative consumption': 'allowNegativeConsumption',
  'assembly use dynamic cost': 'assemblyUseDynamicCost',
  'external item name': 'externalItemName',
  ids: 'ids',
  'unit cost': 'unitCost',
  'sale price': 'salePrice',
  'minimum sale price': 'minSalePrice',
  'reorder level': 'reorderLevel',
  'opening stock': 'openingStock',
  'total quantity': 'ignore',
};

export const MATERIAL_HEADER_LABELS: Record<MaterialFieldKind, string> = {
  materialId: 'Material ID',
  itemName: 'Item Name',
  description: 'Description',
  unit: 'Unit',
  stockType: 'Stock Type',
  category: 'Category',
  categoryId: 'Category ID',
  warehouse: 'Warehouse',
  warehouseId: 'Warehouse ID',
  allowNegativeConsumption: 'Allow Negative Consumption',
  assemblyUseDynamicCost: 'Assembly Use Dynamic Cost',
  externalItemName: 'External Item Name',
  ids: 'IDs',
  unitCost: 'Unit Cost',
  salePrice: 'Sale Price',
  minSalePrice: 'Minimum Sale Price',
  reorderLevel: 'Reorder Level',
  openingStock: 'Opening Stock',
};

/** Same list as the Stock Type dropdown on the material page. */
export const MATERIAL_STOCK_TYPES = [
  'Raw Material',
  'Work In Progress',
  'Finished Goods',
  'Semi-finished',
  'Asset',
  'Service',
  'Stock Assembly',
  'Non-Stock',
  'Other',
] as const;

export function materialHeaderKind(label: string): MaterialHeaderKind | undefined {
  return MATERIAL_HEADER_KINDS[label.trim().toLowerCase()];
}
