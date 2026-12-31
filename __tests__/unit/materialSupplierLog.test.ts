import { buildReceiptCancellationNotes } from '@/lib/utils/receiptCancellation';
import {
  buildMaterialSupplierLog,
  listMaterialSupplies,
  type SupplierLogBatchInput,
} from '@/lib/stock/materialSupplierLog';

function batch(overrides: Partial<SupplierLogBatchInput> & Pick<SupplierLogBatchInput, 'id' | 'receiptNumber'>): SupplierLogBatchInput {
  return {
    warehouseId: 'wh-1',
    warehouseName: 'Main',
    unitCost: 6,
    supplier: 'Acme',
    supplierId: 'sup-1',
    supplierRefName: 'Acme',
    receivedDate: '2026-12-01T00:00:00.000Z',
    createdAt: '2026-12-01T08:00:00.000Z',
    notes: null,
    ...overrides,
  };
}

describe('buildMaterialSupplierLog', () => {
  it('drops opening stock, transfers, cancelled receipts, and nameless batches', () => {
    const suppliers = buildMaterialSupplierLog(
      [
        batch({ id: 'open', receiptNumber: null, supplier: 'Opening balance', supplierId: null }),
        batch({
          id: 'open-grn',
          receiptNumber: 'GRN-OPEN-AM-ACETON',
          supplier: 'Opening Balance',
          supplierId: null,
          supplierRefName: null,
        }),
        batch({ id: 'wh', receiptNumber: 'WH-XFER-ABCDEF12' }),
        batch({ id: 'xfer', receiptNumber: 'XFER-ABCD1234' }),
        batch({
          id: 'cancel',
          receiptNumber: 'GR-CANCEL',
          notes: buildReceiptCancellationNotes(null, '2026-12-02T00:00:00.000Z', 'wrong'),
        }),
        batch({ id: 'blank', receiptNumber: 'GR-BLANK', supplier: '  ', supplierId: null, supplierRefName: null }),
        batch({ id: 'user-xfer', receiptNumber: 'XFER-2026/001', supplier: 'Kept', supplierId: 'sup-kept', supplierRefName: 'Kept' }),
        batch({ id: 'note', receiptNumber: 'DN-1', supplier: 'Hidden', supplierId: 'sup-hidden', supplierRefName: 'Hidden' }),
      ],
      new Set(['DN-1'])
    );

    expect(suppliers.map((supplier) => supplier.supplierName)).toEqual(['Kept']);
    expect(suppliers[0].supplies[0].receiptNumber).toBe('XFER-2026/001');
  });

  it('merges a name-only receipt into the supplier record and keeps one last price', () => {
    const suppliers = buildMaterialSupplierLog([
      batch({
        id: 'new',
        receiptNumber: 'GR-2',
        supplierId: 'sup-1',
        supplier: 'Acme',
        supplierRefName: 'Acme Ltd',
        receivedDate: '2026-12-08T00:00:00.000Z',
        createdAt: '2026-12-08T09:00:00.000Z',
        unitCost: 6,
        warehouseName: 'Factory',
      }),
      batch({
        id: 'old',
        receiptNumber: 'GR-1',
        supplierId: null,
        supplier: ' acme ',
        supplierRefName: null,
        receivedDate: '2026-11-01T00:00:00.000Z',
        createdAt: '2026-11-01T09:00:00.000Z',
        unitCost: 5,
      }),
    ]);

    expect(suppliers).toHaveLength(1);
    expect(suppliers[0].supplierId).toBe('sup-1');
    expect(suppliers[0].supplierName).toBe('Acme Ltd');
    expect(suppliers[0].lastPrice).toBe(6);
    expect(suppliers[0].supplies.map((supply) => supply.receiptNumber)).toEqual(['GR-2', 'GR-1']);
    expect(suppliers[0].supplies[0].price).toBe(suppliers[0].lastPrice);
  });

  it('counts five receipts and keeps every warehouse line of those receipts', () => {
    const rows: SupplierLogBatchInput[] = [];
    for (let index = 0; index < 6; index += 1) {
      const day = String(index + 1).padStart(2, '0');
      rows.push(
        batch({
          id: `a-${index}`,
          receiptNumber: `GR-${index}`,
          warehouseId: 'wh-a',
          warehouseName: 'A',
          receivedDate: `2026-12-${day}T00:00:00.000Z`,
          createdAt: `2026-12-${day}T08:00:00.000Z`,
          unitCost: 10 + index,
        })
      );
    }
    rows.push(
      batch({
        id: 'split',
        receiptNumber: 'GR-5',
        warehouseId: 'wh-b',
        warehouseName: 'B',
        receivedDate: '2026-12-06T00:00:00.000Z',
        createdAt: '2026-12-06T07:00:00.000Z',
        unitCost: 4,
      })
    );
    rows.push(
      batch({
        id: 'dup',
        receiptNumber: 'GR-5',
        warehouseId: 'wh-a',
        warehouseName: 'A',
        receivedDate: '2026-12-06T00:00:00.000Z',
        createdAt: '2026-12-06T06:00:00.000Z',
        unitCost: 15,
      })
    );

    const [supplier] = buildMaterialSupplierLog(rows);
    const receiptNumbers = [...new Set(supplier.supplies.map((supply) => supply.receiptNumber))];

    expect(receiptNumbers).toEqual(['GR-5', 'GR-4', 'GR-3', 'GR-2', 'GR-1']);
    expect(supplier.supplies.filter((supply) => supply.receiptNumber === 'GR-5')).toEqual([
      expect.objectContaining({ warehouseName: 'A', price: 15 }),
      expect.objectContaining({ warehouseName: 'B', price: 4 }),
    ]);
    expect(supplier.lastPrice).toBe(15);
    expect(supplier.supplies[0].price).toBe(15);
  });

  it('sends a name-only receipt to the newer supplier when two records share the name', () => {
    const suppliers = buildMaterialSupplierLog([
      batch({
        id: 'late',
        receiptNumber: 'GR-LATE',
        supplierId: 'sup-new',
        supplier: 'Acme',
        supplierRefName: 'Acme',
        receivedDate: '2026-12-08T00:00:00.000Z',
        unitCost: 9,
      }),
      batch({
        id: 'early',
        receiptNumber: 'GR-EARLY',
        supplierId: 'sup-old',
        supplier: 'Acme',
        supplierRefName: 'Acme',
        receivedDate: '2026-12-01T00:00:00.000Z',
        unitCost: 3,
      }),
      batch({
        id: 'loose',
        receiptNumber: 'GR-LOOSE',
        supplierId: null,
        supplier: 'Acme',
        supplierRefName: null,
        receivedDate: '2026-12-04T00:00:00.000Z',
        unitCost: 7,
      }),
    ]);

    const newer = suppliers.find((supplier) => supplier.supplierId === 'sup-new');
    const older = suppliers.find((supplier) => supplier.supplierId === 'sup-old');
    expect(suppliers).toHaveLength(2);
    expect(newer?.supplies.map((supply) => supply.receiptNumber)).toEqual(['GR-LATE', 'GR-LOOSE']);
    expect(older?.supplies.map((supply) => supply.receiptNumber)).toEqual(['GR-EARLY']);
  });

  it('shows the typed purchase price and its unit when the receipt stored them', () => {
    const [supplier] = buildMaterialSupplierLog([
      batch({
        id: 'drum',
        receiptNumber: 'GR-DRUM',
        unitCost: 6 / 190,
        displayUnitCost: 6,
        displayUnit: 'drum',
      }),
    ]);

    expect(supplier.lastPrice).toBe(6);
    expect(supplier.lastUnit).toBe('drum');
    expect(supplier.supplies[0].unit).toBe('drum');
  });

  it('uses the typed quantity and goods-receipt unit cost for the line total', () => {
    const [drum] = buildMaterialSupplierLog([
      batch({
        id: 'drum',
        receiptNumber: 'GR-DRUM',
        unitCost: 6 / 190,
        quantityReceived: 380,
        displayQuantity: 2,
        displayUnitCost: 6,
        displayUnit: 'drum',
      }),
    ]);
    const [base] = buildMaterialSupplierLog([
      batch({
        id: 'base',
        receiptNumber: 'GR-BASE',
        unitCost: 11.6,
        quantityReceived: 2925,
      }),
    ]);

    expect(drum.lastQuantity).toBe(2);
    expect(drum.supplies[0]).toMatchObject({ quantity: 2, price: 6, totalCost: 12 });
    expect(base.lastQuantity).toBe(2925);
    expect(base.supplies[0]).toMatchObject({ quantity: 2925, price: 11.6, totalCost: 33930 });
  });

  it('keeps adjusted receipts and orders suppliers by the latest receipt date', () => {
    const suppliers = buildMaterialSupplierLog([
      batch({
        id: 'old-supplier',
        receiptNumber: 'GR-OLD',
        supplierId: 'sup-old',
        supplierRefName: 'Old Co',
        supplier: 'Old Co',
        receivedDate: '2026-01-01T00:00:00.000Z',
        notes: 'Updated\n[RECEIPT_ADJUSTED_AT:2026-02-01T00:00:00.000Z]',
        unitCost: 2,
      }),
      batch({
        id: 'new-supplier',
        receiptNumber: 'GR-NEW',
        supplierId: 'sup-new',
        supplierRefName: 'New Co',
        supplier: 'New Co',
        receivedDate: '2026-06-01T00:00:00.000Z',
        unitCost: 8,
        warehouseName: '   ',
      }),
    ]);

    expect(suppliers.map((supplier) => supplier.supplierName)).toEqual(['New Co', 'Old Co']);
    expect(suppliers[0].supplies[0].warehouseName).toBeNull();
  });

  it('lists the whole history of every supplier in one list, latest first', () => {
    const rows = Array.from({ length: 8 }, (_, index) =>
      batch({
        id: `s-${index}`,
        receiptNumber: `GR-${index}`,
        supplierId: index % 2 ? 'sup-b' : 'sup-a',
        supplierRefName: index % 2 ? 'Beta' : 'Alpha',
        receivedDate: `2026-12-0${index + 1}T00:00:00.000Z`,
        createdAt: `2026-12-0${index + 1}T08:00:00.000Z`,
      })
    );
    rows.push(...Array.from({ length: 6 }, (_, index) =>
      batch({
        id: `old-${index}`,
        receiptNumber: `OLD-${index}`,
        supplierId: 'sup-a',
        supplierRefName: 'Alpha',
        receivedDate: `2026-11-0${index + 1}T00:00:00.000Z`,
        createdAt: `2026-11-0${index + 1}T08:00:00.000Z`,
      })
    ));

    const supplies = listMaterialSupplies(buildMaterialSupplierLog(rows, new Set(), Infinity));

    expect(supplies).toHaveLength(14);
    expect(supplies.slice(0, 3).map((supply) => [supply.receiptNumber, supply.supplierName])).toEqual([
      ['GR-7', 'Beta'],
      ['GR-6', 'Alpha'],
      ['GR-5', 'Beta'],
    ]);
    expect(supplies.at(-1)?.receiptNumber).toBe('OLD-0');
  });
});
