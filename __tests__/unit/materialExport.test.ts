import * as XLSX from 'xlsx';

import { classifyMaterialColumnSheet, type CatalogMaterial, type SheetCell } from '@/lib/import-export/materialColumnUpdate';
import { materialExportColumns, materialExportSheet, type ExportMaterial } from '@/lib/import-export/materialExport';

const material: ExportMaterial = {
  id: 'm1', name: 'Resin', description: 'Clear', unit: 'KG', stockType: 'Raw Material', category: 'Chemical', categoryId: 'c1',
  warehouse: 'Main', warehouseId: 'w1', allowNegativeConsumption: true, assemblyUseDynamicCost: true, externalItemName: 'RS', ids: 'A, B',
  unitCost: 5, salePrice: 9, minSalePrice: 7, reorderLevel: 20, currentStock: 12,
};
const catalog: CatalogMaterial = {
  id: 'm1', name: 'Resin', description: 'Clear', unit: 'KG', stockType: 'Raw Material', category: 'Chemical', categoryId: 'c1',
  warehouse: 'Main', warehouseId: 'w1', allowNegativeConsumption: true, assemblyUseDynamicCost: true, externalItemName: 'RS', ids: 'A, B',
  unitCost: 5, salePrice: 9, minSalePrice: 7, reorderLevel: 20,
};
const lookups = { units: [{ id: 'u1', name: 'KG' }], categories: [{ id: 'c1', name: 'Chemical' }], warehouses: [{ id: 'w1', name: 'Main' }] };

const labels = (lowStock: boolean, showCost: boolean) => materialExportColumns({ lowStock, showCost }).map((column) => column.label);
const inFile = (rows: unknown[][]) => {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'Materials');
  const read = XLSX.read(XLSX.write(book, { type: 'array', bookType: 'xlsx' }), { type: 'array' });
  return XLSX.utils.sheet_to_json<SheetCell[]>(read.Sheets.Materials, { header: 1, defval: null });
};

describe('material export columns', () => {
  it('has the sale price and the minimum sale price for everyone, and the unit cost only by permission', () => {
    for (const lowStock of [false, true]) {
      expect(labels(lowStock, false)).toEqual(expect.arrayContaining(['Sale Price', 'Minimum Sale Price']));
      expect(labels(lowStock, false)).not.toContain('Unit Cost');
      expect(labels(lowStock, true)).toEqual(expect.arrayContaining(['Unit Cost', 'Sale Price', 'Minimum Sale Price']));
    }
  });

  it('writes only the picked columns', () => {
    const picked = materialExportColumns({ lowStock: false, showCost: false }).filter((column) => ['itemName', 'salePrice', 'minSalePrice'].includes(column.key));
    expect(inFile(materialExportSheet([material, { ...material, salePrice: null, minSalePrice: null }], picked))).toEqual([
      ['Item Name', 'Sale Price', 'Minimum Sale Price'],
      ['Resin', 9, 7],
      ['Resin', '', ''],
    ]);
  });

  it('gives the low stock file one column for each warehouse', () => {
    const picked = materialExportColumns({ lowStock: true, showCost: false }).filter((column) => ['itemName', 'warehouseStock', 'totalQuantity'].includes(column.key));
    const stock = { warehouses: [{ id: 'w1', name: 'Main' }, { id: 'w2', name: 'Main' }], qtyByMaterial: new Map([['m1', { w1: 2.5, w2: 1 }]]) };
    expect(materialExportSheet([material], picked, stock)).toEqual([['Item Name', 'Main', 'Main (2)', 'Total Quantity'], ['Resin', 2.5, 1, 3.5]]);
  });
});

describe('a file with columns left out, imported back', () => {
  const all = materialExportColumns({ lowStock: false, showCost: true });
  const statusOf = (keys: string[]) => {
    const rows = inFile(materialExportSheet([material], all.filter((column) => keys.includes(column.key))));
    return classifyMaterialColumnSheet(rows, [catalog], lookups);
  };

  it('changes nothing, whichever column is left out', () => {
    for (const left of all.filter((column) => column.key !== 'materialId')) {
      const result = statusOf(all.map((column) => column.key).filter((key) => key !== left.key));
      expect(result.rows.map((row) => [row.status, row.changes])).toEqual([['unchanged', []]]);
      expect(result.unknownColumns).toEqual([]);
    }
    expect(statusOf(['materialId', 'salePrice', 'minSalePrice']).rows[0]).toMatchObject({ status: 'unchanged', changes: [] });
  });

  it('skips the row when Material ID is left out', () => {
    const result = statusOf(all.map((column) => column.key).filter((key) => key !== 'materialId'));
    expect(result.rows[0]).toMatchObject({ status: 'skipped', newMaterial: null });
  });

  it('is refused without Material ID and Item Name', () => {
    expect(statusOf(['unit', 'salePrice']).ok).toBe(false);
  });
});
