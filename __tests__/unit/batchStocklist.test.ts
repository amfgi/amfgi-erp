import * as XLSX from 'xlsx-js-style';

import { batchStocklist, type BatchStocklistMaterial } from '@/lib/stock/batchStocklist';
import { batchStocklistLines, buildBatchStocklistExcel } from '@/lib/stock/batchStocklistExport';
import { materialBatchStock, type MaterialBatchInput } from '@/lib/stock/materialBatchStock';

const warehouses = [{ id: 'w1', name: 'Main' }, { id: 'w2', name: 'Yard' }];

function batch(id: string, warehouseId: string | null, quantityAvailable: number, unitCost: number, received: string, created = received): MaterialBatchInput {
  return {
    id, batchNumber: `BATCH-${id}`, warehouseId, warehouseName: null, quantityAvailable, unitCost,
    receiptNumber: `R-${id}`, supplierName: 'Supplier', transfer: null, receivedDate: new Date(received), createdAt: new Date(created),
  };
}

function material(over: Partial<BatchStocklistMaterial>): BatchStocklistMaterial {
  return { id: 'm1', name: 'Acetone', unit: 'kg', stockType: 'Raw Material', unitCost: 2, currentStock: 0, batches: [], stocks: [], ...over };
}

describe('batchStocklist', () => {
  const acetone = material({
    currentStock: 160,
    stocks: [{ warehouseId: 'w1', quantity: 140 }, { warehouseId: 'w2', quantity: 20 }],
    batches: [
      batch('late', 'w1', 60, 6, '2026-12-18', '2026-12-18T10:00:00Z'),
      batch('early', 'w1', 40, 5.5, '2026-12-18', '2026-12-18T09:00:00Z'),
      batch('old', 'w1', 40, 5, '2026-12-05'),
      batch('empty', 'w1', 0, 9, '2026-12-01'),
      batch('yard', 'w2', 20, 7, '2026-12-01'),
    ],
  });

  it('groups by warehouse and item, in the order batches go out', () => {
    const stock = batchStocklist({ warehouses, materials: [acetone] });
    expect(stock.warehouses.map((group) => [group.name, group.value, group.items[0].quantity, group.items[0].rows.map((row) => row.id)])).toEqual([
      ['Main', 780, 140, ['old', 'early', 'late']],
      ['Yard', 140, 20, ['yard']],
    ]);
    expect(stock.value).toBe(920);
  });

  it('gives only the chosen warehouse, with its own total', () => {
    const stock = batchStocklist({ warehouses, materials: [acetone], warehouseId: 'w2' });
    expect(stock.warehouses.map((group) => group.name)).toEqual(['Yard']);
    expect(stock.value).toBe(140);
  });

  it('adds up to the stock value of the item, also without batches, below zero and outside a warehouse', () => {
    const cases = [
      acetone,
      material({ currentStock: 15, stocks: [{ warehouseId: 'w1', quantity: 15 }], batches: [batch('a', 'w1', 10, 3, '2026-01-01')] }),
      material({ currentStock: -4, stocks: [{ warehouseId: 'w1', quantity: -4 }] }),
      material({ currentStock: 10, stocks: [{ warehouseId: 'w1', quantity: 7 }], batches: [batch('a', 'w1', 7, 3.3333333333, '2026-01-01'), batch('b', null, 1, 4, '2026-01-01')] }),
      material({ currentStock: 3, stocks: [{ warehouseId: 'w1', quantity: 2 }, { warehouseId: 'w2', quantity: 1 }], batches: [batch('a', 'w1', 1, 33.3333333333, '2026-01-01'), batch('b', 'w1', 1, 33.3333333333, '2026-01-02'), batch('c', 'w2', 1, 33.3333333333, '2026-01-01')] }),
    ];
    for (const item of cases) {
      const stock = batchStocklist({ warehouses, materials: [item] });
      const rows = stock.warehouses.flatMap((group) => group.items.flatMap((entry) => entry.rows));
      expect(stock.value).toBe(materialBatchStock(item).value);
      expect(Math.round(rows.reduce((sum, row) => sum + row.value, 0) * 100) / 100).toBe(stock.value);
      expect(rows.reduce((sum, row) => sum + row.quantity, 0)).toBeCloseTo(item.currentStock, 3);
    }
  });

  it('averages each item inside its warehouse', () => {
    const [main, yard] = batchStocklist({ warehouses, materials: [acetone] }).warehouses;
    expect(main.items[0].averageCost).toBeCloseTo(780 / 140, 10);
    expect(yard.items[0].averageCost).toBe(7);
    const one = material({ currentStock: 1, stocks: [{ warehouseId: 'w1', quantity: 1 }], batches: [batch('a', 'w1', 1, 33.3333333333, '2026-01-01')] });
    expect(batchStocklist({ warehouses, materials: [one] }).warehouses[0].items[0].averageCost).toBe(33.3333333333);
    const below = material({ currentStock: -4, stocks: [{ warehouseId: 'w1', quantity: -4 }] });
    expect(batchStocklist({ warehouses, materials: [below] }).warehouses[0].items[0].averageCost).toBeNull();
  });

  it('puts every batch and total in the file', () => {
    const lines = batchStocklistLines(batchStocklist({ warehouses, materials: [acetone] }));
    expect(lines.map((line) => (line.kind === 'total' ? `${line.label} ${line.value}` : `${line.warehouse} ${line.batch} ${line.value}`))).toEqual([
      'Main Receipt R-old 200', 'Main Receipt R-early 220', 'Main Receipt R-late 360', 'Main total 780',
      'Yard Receipt R-yard 140', 'Yard total 140', 'Grand total 920',
    ]);
  });

  it('has no price, value or total in the file of someone who may not see the cost', async () => {
    const file = async (showCost: boolean) => {
      const blob = buildBatchStocklistExcel({
        companyName: 'Company', currencyCode: 'AED', warehouseFilter: 'All warehouses', search: '', date: '2026-12-31',
        stock: batchStocklist({ warehouses, materials: [acetone] }), showCost,
      });
      const book = XLSX.read(new Uint8Array(await blob.arrayBuffer()), { type: 'array' });
      return XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[book.SheetNames[0]], { header: 1 });
    };
    const start = (rows: unknown[][]) => rows.findIndex((row) => row[0] === 'Warehouse');

    const full = await file(true);
    expect(full[start(full)]).toHaveLength(10);
    const rows = await file(false);
    expect(rows[start(rows)]).toEqual(['Warehouse', 'Item', 'Batch', 'Supplier', 'Received', 'In stock', 'Unit']);
    expect(rows.slice(start(rows) + 1)).toHaveLength(4);
    expect(rows.slice(start(rows) + 1).every((row) => row.length <= 7)).toBe(true);
    expect(JSON.stringify(rows)).not.toMatch(/total/i);
  });
});
