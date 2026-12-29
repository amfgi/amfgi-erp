import { splitFils } from '@/lib/accounting/stockLedger';
import { batchReceivedDate, batchSource, compareFifoBatches, type MaterialBatchInput } from '@/lib/stock/materialBatchStock';
import { isNonStock } from '@/lib/materials/nonStock';
import { roundStockQty } from '@/lib/utils/decimal';

export type BatchStocklistRow = {
  id: string;
  receivedDate: string | null;
  source: string;
  href: string | null;
  supplierName: string | null;
  quantity: number;
  unitCost: number;
  value: number;
};

export type BatchStocklistItem = {
  materialId: string;
  materialName: string;
  unit: string;
  quantity: number;
  value: number;
  /** Value of these batches for one unit. Null when there is no stock to divide by. */
  averageCost: number | null;
  rows: BatchStocklistRow[];
};

export type BatchStocklistWarehouse = {
  id: string;
  name: string;
  value: number;
  items: BatchStocklistItem[];
};

export type BatchStocklist = {
  warehouses: BatchStocklistWarehouse[];
  value: number;
};

export type BatchStocklistMaterial = {
  id: string;
  name: string;
  unit: string;
  stockType: string;
  unitCost: number;
  currentStock: number;
  batches: MaterialBatchInput[];
  stocks: Array<{ warehouseId: string; quantity: number }>;
};

const NO_WAREHOUSE = 'none';

const sumMoney = (values: number[]) => Math.round(values.reduce((sum, value) => sum + value, 0) * 100) / 100;

/**
 * Every batch that still holds stock, by warehouse and item, in the order dispatch takes them.
 * Stock of a warehouse that no batch holds gets a line at the item's unit cost, so an item adds up to
 * its stock on hand and its stock value. A Non-Stock item shows its quantity at a value of zero.
 */
export function batchStocklist(input: {
  /** In the order they are shown. */
  warehouses: Array<{ id: string; name: string }>;
  /** In the order they are shown. */
  materials: BatchStocklistMaterial[];
  warehouseId?: string | null;
}): BatchStocklist {
  const groups = new Map<string, BatchStocklistWarehouse>(
    [...input.warehouses, { id: NO_WAREHOUSE, name: 'No warehouse' }].map((row) => [row.id, { ...row, value: 0, items: [] }]),
  );

  for (const material of input.materials) {
    const inWarehouses = material.stocks.reduce((sum, stock) => sum + stock.quantity, 0);
    const onHand = new Map(material.stocks.map((stock) => [stock.warehouseId, stock.quantity]));
    onHand.set(NO_WAREHOUSE, material.currentStock - inWarehouses);

    const open = material.batches.filter((batch) => batch.quantityAvailable !== 0).sort(compareFifoBatches);
    const lines = [...groups.keys()].flatMap((warehouseId) => {
      const batches = open.filter((batch) => (batch.warehouseId ?? NO_WAREHOUSE) === warehouseId);
      const rest = roundStockQty((onHand.get(warehouseId) ?? 0) - batches.reduce((sum, batch) => sum + batch.quantityAvailable, 0));
      return [
        ...batches.map((batch) => ({
          warehouseId,
          row: {
            id: batch.id,
            receivedDate: batchReceivedDate(batch),
            ...batchSource(batch),
            quantity: batch.quantityAvailable,
            unitCost: batch.unitCost,
          },
        })),
        ...(rest === 0
          ? []
          : [{
              warehouseId,
              row: {
                id: `rest-${warehouseId}-${material.id}`,
                receivedDate: null,
                source: rest > 0 ? 'Not in a batch' : 'Went out without a batch',
                href: null,
                supplierName: null,
                quantity: rest,
                unitCost: material.unitCost,
              },
            }]),
      ];
    });

    // Rounded over the whole item, so its lines add up to the stock value on its own page.
    const valued = !isNonStock(material.stockType);
    const amounts = lines.map(({ row }) => ({ amount: valued ? row.quantity * row.unitCost : 0 }));
    const fils = splitFils(Math.round(amounts.reduce((sum, share) => sum + share.amount, 0) * 100), amounts);
    lines.forEach(({ warehouseId, row }, index) => {
      const group = groups.get(warehouseId)!;
      let item = group.items.at(-1);
      if (item?.materialId !== material.id) {
        item = { materialId: material.id, materialName: material.name, unit: material.unit, quantity: 0, value: 0, averageCost: null, rows: [] };
        group.items.push(item);
      }
      item.rows.push({ ...row, value: fils[index].fils / 100 });
      item.quantity = roundStockQty(item.quantity + row.quantity);
      item.value = sumMoney([item.value, fils[index].fils / 100]);
    });
  }

  const nonStockIds = new Set(input.materials.filter((material) => isNonStock(material.stockType)).map((material) => material.id));
  for (const item of [...groups.values()].flatMap((group) => group.items)) {
    // From the unrounded amounts, so an item with one price shows that same price.
    const amount = nonStockIds.has(item.materialId) ? 0 : item.rows.reduce((sum, row) => sum + row.quantity * row.unitCost, 0);
    item.averageCost = item.quantity > 0 ? amount / item.quantity : null;
  }

  const warehouses = [...groups.values()]
    .filter((group) => group.items.length > 0 && (!input.warehouseId || group.id === input.warehouseId))
    .map((group) => ({ ...group, value: sumMoney(group.items.map((item) => item.value)) }));
  return { warehouses, value: sumMoney(warehouses.map((group) => group.value)) };
}
