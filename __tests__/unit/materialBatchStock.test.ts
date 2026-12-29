import { materialBatchStock, type MaterialBatchInput } from '@/lib/stock/materialBatchStock';
import { calculateFIFOConsumption } from '@/lib/utils/fifoConsumption';

function batch(id: string, quantityAvailable: number, unitCost: number, received: string, over: Partial<MaterialBatchInput> = {}): MaterialBatchInput {
  return {
    id,
    batchNumber: `BATCH-${id}`,
    warehouseId: 'w1',
    warehouseName: 'Main',
    quantityAvailable,
    unitCost,
    receiptNumber: `R-${id}`,
    supplierName: 'Supplier',
    transfer: null,
    receivedDate: new Date(received),
    createdAt: new Date(received),
    ...over,
  };
}

const sum = (values: number[]) => Math.round(values.reduce((total, value) => total + value, 0) * 100) / 100;

describe('materialBatchStock', () => {
  it('lists open batches in the order a dispatch takes them', () => {
    const batches = [batch('new', 100, 5.5, '2026-12-18'), batch('used', 0, 4, '2026-12-01'), batch('old', 40, 5, '2026-12-05')];
    const stock = materialBatchStock({ stockType: 'Raw Material', currentStock: 140, unitCost: 5.5, batches });
    expect(stock.rows.map((row) => [row.id, row.quantity, row.unitCost, row.value])).toEqual([
      ['old', 40, 5, 200],
      ['new', 100, 5.5, 550],
    ]);
    expect(stock).toMatchObject({ quantity: 140, value: 750, unbatched: null });
    expect(calculateFIFOConsumption(batches, 140).batchesUsed.map((used) => used.batchId)).toEqual(stock.rows.map((row) => row.id));
  });

  it('keeps warehouses apart, oldest first in each', () => {
    const stock = materialBatchStock({
      stockType: 'Raw Material',
      currentStock: 30,
      unitCost: 1,
      batches: [
        batch('b1', 10, 1, '2026-01-01', { warehouseId: 'w2', warehouseName: 'Yard' }),
        batch('a2', 10, 1, '2026-03-01'),
        batch('a1', 10, 1, '2026-02-01'),
      ],
    });
    expect(stock.rows.map((row) => row.id)).toEqual(['a1', 'a2', 'b1']);
  });

  it('has rows that add up to the total when prices do not divide evenly', () => {
    expect(materialBatchStock({ stockType: 'Raw Material', currentStock: 300, unitCost: 16.6667, batches: [batch('a', 300, 16.6666666667, '2026-01-01')] }).value).toBe(5000);
    const stock = materialBatchStock({
      stockType: 'Raw Material',
      currentStock: 3,
      unitCost: 1,
      batches: ['a', 'b', 'c'].map((id, day) => batch(id, 1, 33.3333333333, `2026-01-0${day + 1}`)),
    });
    expect(stock.value).toBe(100);
    expect(sum(stock.rows.map((row) => row.value))).toBe(100);
  });

  it('shows stock no batch holds, and stock that went out beyond the batches', () => {
    const more = materialBatchStock({ stockType: 'Raw Material', currentStock: 15, unitCost: 2, batches: [batch('a', 10, 3, '2026-01-01')] });
    expect(more.unbatched).toEqual({ quantity: 5, unitCost: 2, value: 10 });
    expect(more.value).toBe(40);
    const less = materialBatchStock({ stockType: 'Raw Material', currentStock: -4, unitCost: 2, batches: [] });
    expect(less).toMatchObject({ rows: [], unbatched: { quantity: -4, value: -8 }, quantity: -4, value: -8 });
  });

  it('is not fooled by float sums', () => {
    const batches = [batch('a', 0.1, 1, '2026-01-01'), batch('b', 0.2, 1, '2026-01-02')];
    expect(materialBatchStock({ stockType: 'Raw Material', currentStock: 0.3, unitCost: 1, batches }).unbatched).toBeNull();
  });

  it('names where a batch came from', () => {
    const rows = materialBatchStock({
      stockType: 'Raw Material',
      currentStock: 4,
      unitCost: 1,
      batches: [
        batch('a', 1, 1, '2026-01-01'),
        batch('b', 1, 1, '2026-01-02', { receiptNumber: 'WH-XFER-ABCD1234', transfer: { id: 't1', transferNumber: 'WT-0001' } }),
        batch('c', 1, 1, '2026-01-03', { receiptNumber: 'XFER-ABCD1234' }),
        batch('d', 1, 1, '2020-01-01', { batchNumber: 'OPENING-m-1', receiptNumber: null, supplierName: 'Opening Balance' }),
      ],
    }).rows;
    expect(rows.map((row) => [row.source, row.href])).toEqual([
      ['Opening Balance', null],
      ['Receipt R-a', '/stock/goods-receipt/receive?view=R-a'],
      ['Transfer WT-0001', '/stock/warehouse-transfers/t1'],
      ['XFER-ABCD1234', null],
    ]);
    expect(rows[0].receivedDate).toBeNull();
  });
});
