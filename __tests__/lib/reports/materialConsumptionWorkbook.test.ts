import * as XLSX from 'xlsx';

import { buildMaterialConsumptionWorkbook } from '@/lib/reports/materialConsumption';

describe('material consumption workbook', () => {
  it('writes material rows and totals per unit', () => {
    const workbook = buildMaterialConsumptionWorkbook({
      from: '2026-07-01',
      to: '2026-07-31',
      dateRangeLabel: '2026-07-01 to 2026-07-31',
      materialLabel: 'name',
      rows: [
        {
          materialId: 'mat-1',
          materialLabel: 'Cement',
          unit: 'bag',
          netQty: 10,
          unitCost: 20,
          netCost: 200,
        },
        {
          materialId: 'mat-2',
          materialLabel: 'Resin',
          unit: 'liter',
          netQty: 5,
          unitCost: 10,
          netCost: 50,
        },
      ],
      totals: {
        materialCount: 2,
        qtyByUnit: [
          { unit: 'bag', quantity: 10 },
          { unit: 'liter', quantity: 5 },
        ],
        netCost: 250,
      },
    });

    const sheet = workbook.Sheets.Consumption;
    expect(sheet).toBeDefined();
    const rows = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1 });
    expect(rows.some((row) => row[0] === 'Cement' && row[2] === 10)).toBe(true);
    expect(rows.filter((row) => row[0] === 'Total qty').map((row) => [row[1], row[2]])).toEqual([
      ['bag', 10],
      ['liter', 5],
    ]);
    expect(rows.some((row) => row[0] === 'Total cost' && row[4] === 250)).toBe(true);
  });

  it('leaves the cost out for someone who may not see it', () => {
    const workbook = buildMaterialConsumptionWorkbook(
      {
        from: '2026-07-01',
        to: '2026-07-31',
        dateRangeLabel: '2026-07-01 to 2026-07-31',
        materialLabel: 'name',
        rows: [{ materialId: 'mat-1', materialLabel: 'Cement', unit: 'bag', netQty: 10, unitCost: 21, netCost: 210 }],
        totals: { materialCount: 1, qtyByUnit: [{ unit: 'bag', quantity: 10 }], netCost: 210 },
      },
      false,
    );
    const cells = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets.Consumption, { header: 1 }).flat();
    expect(cells).toContain('Cement');
    expect(cells).not.toContain(21);
    expect(cells).not.toContain(210);
    expect(cells.some((cell) => /cost/i.test(String(cell)))).toBe(false);
  });
});
