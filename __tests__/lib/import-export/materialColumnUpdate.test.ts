import {
  classifyMaterialColumnSheet,
  minimumProblemAfter,
  partitionColumnChanges,
  type CatalogMaterial,
  type ColumnLookups,
  type MaterialColumnChange,
} from '@/lib/import-export/materialColumnUpdate';

const lookups: ColumnLookups = {
  units: [
    { id: 'u-pcs', name: 'PCS' },
    { id: 'u-kg', name: 'KG' },
  ],
  categories: [
    { id: 'cat-fg', name: 'Fiberglass' },
    { id: 'cat-rm', name: 'Raw' },
  ],
  warehouses: [
    { id: 'wh-main', name: 'Main' },
    { id: 'wh-yard', name: 'Yard' },
  ],
};

function material(overrides: Partial<CatalogMaterial> = {}): CatalogMaterial {
  return {
    id: 'mat-1',
    name: 'Bolt',
    description: 'Hex bolt',
    unit: 'PCS',
    stockType: 'Raw Material',
    category: 'Raw',
    categoryId: 'cat-rm',
    warehouse: 'Main',
    warehouseId: 'wh-main',
    allowNegativeConsumption: false,
    assemblyUseDynamicCost: true,
    externalItemName: null,
    ids: null,
    unitCost: 10,
    salePrice: 20,
    minSalePrice: 15,
    reorderLevel: 50,
    ...overrides,
  };
}

describe('classifyMaterialColumnSheet', () => {
  it('updates only the columns kept in the file when id and name match', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['Material ID', 'Item Name', 'Reorder Level'],
        ['mat-1', 'Bolt', 80],
      ],
      [material()],
      lookups
    );

    expect(result.ok).toBe(true);
    expect(result.rows[0]).toMatchObject({
      status: 'update',
      changes: [{ field: 'reorderLevel', from: 50, to: 80 }],
    });
  });

  it('updates every changed column and leaves matching values out', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['Material ID', 'Item Name', 'Description', 'Unit Cost', 'Reorder Level'],
        ['mat-1', 'Bolt', 'Hex bolt', 12.5, 50],
      ],
      [material()],
      lookups
    );

    expect(result.rows[0]?.status).toBe('update');
    expect(result.rows[0]?.changes.map((change) => change.field)).toEqual(['unitCost']);
  });

  it('skips a row when the value is already saved', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['Material ID', 'Item Name', 'Reorder Level'],
        ['mat-1', 'Bolt', 50],
      ],
      [material()],
      lookups
    );

    expect(result.rows[0]?.status).toBe('unchanged');
    expect(result.rows[0]?.changes).toEqual([]);
  });

  it('treats 50 and 50.000 as the same reorder level', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['material id', 'item name', 'reorder level'],
        ['mat-1', 'Bolt', 50.0],
      ],
      [material({ reorderLevel: 50 })],
      lookups
    );

    expect(result.rows[0]?.status).toBe('unchanged');
  });

  it('does not clear a field when its cell is blank', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['Material ID', 'Item Name', 'Description', 'Reorder Level'],
        ['mat-1', 'Bolt', '', 80],
      ],
      [material()],
      lookups
    );

    expect(result.rows[0]?.status).toBe('update');
    expect(result.rows[0]?.changes.map((change) => change.field)).toEqual(['reorderLevel']);
  });

  it('ignores a blank column left between the kept columns', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['Material ID', '', 'Item Name', 'Reorder Level'],
        ['mat-1', 'ignore me', 'Bolt', 80],
      ],
      [material()],
      lookups
    );

    expect(result.ok).toBe(true);
    expect(result.rows[0]?.changes.map((change) => change.field)).toEqual(['reorderLevel']);
  });

  it('matches by Material ID only and treats a different Item Name as a rename', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['Material ID', 'Item Name', 'Reorder Level'],
        ['mat-1', 'Nut', 80],
      ],
      [material()],
      lookups
    );

    expect(result.rows[0]?.status).toBe('update');
    expect(result.rows[0]?.changes.map((change) => [change.field, change.to])).toEqual([
      ['name', 'Nut'],
      ['reorderLevel', 80],
    ]);
  });

  it('skips a rename to a name another material already uses', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['Material ID', 'Item Name'],
        ['mat-1', 'nut'],
      ],
      [material(), material({ id: 'mat-2', name: 'Nut' })],
      lookups
    );

    expect(result.rows[0]).toMatchObject({ status: 'skipped', reason: 'Another material already uses this Item Name' });
  });

  it('works with only Material ID and one column', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['Material ID', 'IDs'],
        ['mat-1', 'abcd,Abcd, dgsh, GHGF'],
      ],
      [material()],
      lookups
    );

    expect(result.rows[0]).toMatchObject({
      status: 'update',
      changes: [{ field: 'ids', label: 'IDs', from: null, to: 'abcd,Abcd, dgsh, GHGF' }],
    });
  });

  it('keeps IDs exactly as typed and sees a casing change as a change', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['Material ID', 'IDs'],
        ['mat-1', '  abcd, ABCD  '],
        ['mat-2', 'x1,x2'],
      ],
      [material({ ids: 'abcd, Abcd' }), material({ id: 'mat-2', name: 'Nut', ids: 'x1,x2' })],
      lookups
    );

    expect(result.rows[0]?.changes).toEqual([{ field: 'ids', label: 'IDs', from: 'abcd, Abcd', to: 'abcd, ABCD' }]);
    expect(result.rows[1]?.status).toBe('unchanged');
  });

  it('skips a Material ID that is not in the system', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['Material ID', 'Item Name', 'Reorder Level'],
        ['mat-404', 'Ghost', 80],
      ],
      [material()],
      lookups
    );

    expect(result.rows[0]).toMatchObject({ status: 'skipped', reason: 'Material ID was not found' });
  });

  it('creates a row without Material ID as a new material', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['Material ID', 'Item Name', 'Unit', 'Stock Type', 'Category', 'Warehouse', 'IDs', 'Opening Stock'],
        ['', 'Resin', 'kg', 'raw material', 'Brand New', 'Main', 'R-1, r-1', 5],
      ],
      [material()],
      lookups
    );

    expect(result.rows[0]).toMatchObject({
      status: 'new',
      newMaterial: {
        name: 'Resin',
        unit: 'KG',
        stockType: 'Raw Material',
        category: 'Brand New',
        warehouse: 'Main',
        warehouseId: 'wh-main',
        ids: 'R-1, r-1',
        currentStock: 5,
      },
    });
  });

  it('skips a new row whose name already exists', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['Material ID', 'Item Name', 'Unit', 'Stock Type', 'Warehouse'],
        ['', 'bolt', 'PCS', 'Raw Material', 'Main'],
      ],
      [material()],
      lookups
    );

    expect(result.rows[0]?.status).toBe('skipped');
    expect(result.rows[0]?.reason).toContain('already exists');
  });

  it('skips a new row without a warehouse', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['Item Name', 'Unit', 'Stock Type', 'Opening Stock'],
        ['Resin', 'KG', 'Raw Material', 5],
      ],
      [material()],
      lookups
    );

    expect(result.rows[0]).toMatchObject({ status: 'skipped', reason: 'Warehouse is required for a new material' });
  });

  it('accepts a Stock Type the company already uses', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['Item Name', 'Unit', 'Stock Type', 'Warehouse'],
        ['Thinner', 'KG', 'consumable', 'Main'],
      ],
      [material()],
      { ...lookups, stockTypes: ['Consumable'] }
    );

    expect(result.rows[0]).toMatchObject({ status: 'new', newMaterial: { stockType: 'Consumable' } });
  });

  it('leaves an unchanged legacy category alone even when it has no category record', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['Material ID', 'Category', 'Category ID', 'Reorder Level'],
        ['mat-1', 'Solvent', '', 80],
      ],
      [material({ category: 'Solvent', categoryId: null })],
      lookups
    );

    expect(result.rows[0]?.status).toBe('update');
    expect(result.rows[0]?.changes.map((change) => change.field)).toEqual(['reorderLevel']);
  });

  it('rejects a Stock Type outside the dropdown list', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['Material ID', 'Stock Type'],
        ['mat-1', 'Raw Stuff'],
      ],
      [material()],
      lookups
    );

    expect(result.rows[0]?.status).toBe('skipped');
    expect(result.rows[0]?.reason).toContain('Stock Type must be one of');
  });

  it('saves Stock Type with the dropdown spelling', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['Material ID', 'Stock Type'],
        ['mat-1', 'stock assembly'],
      ],
      [material()],
      lookups
    );

    expect(result.rows[0]?.changes).toEqual([
      { field: 'stockType', label: 'Stock Type', from: 'Raw Material', to: 'Stock Assembly' },
    ]);
  });

  it('does not import Unit Cost for a dynamic-cost Stock Assembly', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['Material ID', 'Unit Cost'],
        ['mat-1', 99],
      ],
      [material({ stockType: 'Stock Assembly', assemblyUseDynamicCost: true })],
      lookups
    );

    expect(result.rows[0]?.status).toBe('skipped');
    expect(result.rows[0]?.reason).toContain('comes from its components');
  });

  it('skips every row when the same material id is repeated', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['Material ID', 'Item Name', 'Reorder Level'],
        ['mat-1', 'Bolt', 80],
        ['mat-1', 'Bolt', 90],
      ],
      [material()],
      lookups
    );

    expect(result.rows).toHaveLength(2);
    expect(result.rows.every((row) => row.status === 'skipped' && row.changes.length === 0)).toBe(true);
    expect(result.rows[0]?.reason).toBe('Duplicate Material ID in this file');
  });

  it('follows the edited Category name when the exported Category ID is left as it was', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['Material ID', 'Item Name', 'Category', 'Category ID'],
        ['mat-1', 'Bolt', 'Fiberglass', 'cat-rm'],
      ],
      [material()],
      lookups
    );

    expect(result.rows[0]?.changes).toEqual([
      {
        field: 'category',
        label: 'Category',
        from: { id: 'cat-rm', name: 'Raw' },
        to: { id: 'cat-fg', name: 'Fiberglass' },
      },
    ]);
  });

  it('skips the whole row when both category id and name were changed and disagree', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['Material ID', 'Item Name', 'Category', 'Category ID', 'Reorder Level'],
        ['mat-1', 'Bolt', 'Fiberglass', 'cat-missing', 80],
      ],
      [material()],
      lookups
    );

    expect(result.rows[0]?.status).toBe('skipped');
    expect(result.rows[0]?.changes).toEqual([]);
  });

  it('updates category name and id together', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['Material ID', 'Item Name', 'Category'],
        ['mat-1', 'Bolt', 'Fiberglass'],
      ],
      [material()],
      lookups
    );

    expect(result.rows[0]?.changes).toEqual([
      {
        field: 'category',
        label: 'Category',
        from: { id: 'cat-rm', name: 'Raw' },
        to: { id: 'cat-fg', name: 'Fiberglass' },
      },
    ]);
  });

  it('skips the row when the warehouse does not exist', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['Material ID', 'Item Name', 'Warehouse'],
        ['mat-1', 'Bolt', 'Missing'],
      ],
      [material()],
      lookups
    );

    expect(result.rows[0]).toMatchObject({
      status: 'skipped',
      reason: 'Warehouse not found',
      changes: [],
    });
  });

  it('ignores opening stock and does not change on-hand quantity', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['Material ID', 'Item Name', 'Opening Stock', 'Reorder Level'],
        ['mat-1', 'Bolt', 999, 80],
      ],
      [material()],
      lookups
    );

    expect(result.ignoredColumns).toEqual(['Opening Stock']);
    expect(result.rows[0]?.changes.map((change) => change.field)).toEqual(['reorderLevel']);
  });

  it('lists an unknown column and does not write it', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['Material ID', 'Item Name', 'Notes', 'Reorder Level'],
        ['mat-1', 'Bolt', 'hello', 80],
      ],
      [material()],
      lookups
    );

    expect(result.unknownColumns).toEqual(['Notes']);
    expect(result.rows[0]?.changes.map((change) => change.field)).toEqual(['reorderLevel']);
  });

  it('rejects a file that is missing the match columns', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['Reorder Level'],
        [80],
      ],
      [material()],
      lookups
    );

    expect(result.ok).toBe(false);
    expect(result.fileError).toBe(
      'The file must include a Material ID column (to update) or an Item Name column (to create).'
    );
  });

  it('skips a negative reorder level without applying other edits on that row', () => {
    const result = classifyMaterialColumnSheet(
      [
        ['Material ID', 'Item Name', 'Description', 'Reorder Level'],
        ['mat-1', 'Bolt', 'Changed', -1],
      ],
      [material()],
      lookups
    );

    expect(result.rows[0]?.status).toBe('skipped');
    expect(result.rows[0]?.changes).toEqual([]);
  });
});

describe('partitionColumnChanges', () => {
  it('does not write a field that changed after the review', () => {
    const change: MaterialColumnChange = {
      field: 'reorderLevel',
      label: 'Reorder Level',
      from: 50,
      to: 80,
    };
    const result = partitionColumnChanges(material({ reorderLevel: 60 }), [change]);

    expect(result.writable).toEqual([]);
    expect(result.drifted).toEqual([change]);
  });

  it('writes a field that still has the reviewed value', () => {
    const change: MaterialColumnChange = {
      field: 'reorderLevel',
      label: 'Reorder Level',
      from: 50,
      to: 80,
    };

    expect(partitionColumnChanges(material(), [change]).writable).toEqual([change]);
  });

  it('skips a change that is already saved instead of reporting drift', () => {
    const change: MaterialColumnChange = {
      field: 'reorderLevel',
      label: 'Reorder Level',
      from: 50,
      to: 80,
    };
    const result = partitionColumnChanges(material({ reorderLevel: 80 }), [change]);

    expect(result.writable).toEqual([]);
    expect(result.drifted).toEqual([]);
  });
});

describe('Sale Price and Minimum Sale Price', () => {
  const HEADER = ['Material ID', 'Sale Price', 'Minimum Sale Price'];
  const row = (sale: number | string | null, min: number | string | null, saved: Partial<CatalogMaterial> = {}) =>
    classifyMaterialColumnSheet([HEADER, ['mat-1', sale, min]], [material(saved)], lookups).rows[0];

  it('updates only the price that differs', () => {
    expect(row(25, 15)).toMatchObject({ status: 'update', changes: [{ field: 'salePrice', from: 20, to: 25 }] });
    expect(row('20.00', 18.5)).toMatchObject({ status: 'update', changes: [{ field: 'minSalePrice', from: 15, to: 18.5 }] });
    expect(row(25, 22, { salePrice: null, minSalePrice: null })?.changes).toMatchObject([
      { field: 'salePrice', from: null, to: 25 },
      { field: 'minSalePrice', from: null, to: 22 },
    ]);
  });

  it('changes nothing for the same or a blank price', () => {
    expect(row(20, 15)).toMatchObject({ status: 'unchanged', changes: [] });
    expect(row(null, '  ')).toMatchObject({ status: 'unchanged', changes: [] });
  });

  it('skips a minimum above the sale price, also against the saved price', () => {
    const reason = 'Minimum sale price cannot be more than the sale price';
    expect(row(20, 21)).toMatchObject({ status: 'skipped', reason });
    expect(row(null, 21)).toMatchObject({ status: 'skipped', reason });
    expect(row(14, null)).toMatchObject({ status: 'skipped', reason });
    expect(row(30, 25)?.status).toBe('update');
    expect(row(null, 21, { stockType: 'Non-Stock' })?.status).toBe('update');
  });

  it('skips a price that is not a number', () => {
    expect(row('abc', null)?.status).toBe('skipped');
    expect(row(-1, null)?.status).toBe('skipped');
  });

  it('does not overwrite a price changed after the review', () => {
    const change: MaterialColumnChange = { field: 'salePrice', label: 'Sale Price', from: 20, to: 25 };
    expect(partitionColumnChanges(material({ salePrice: 22 }), [change])).toEqual({ writable: [], drifted: [change] });
    expect(partitionColumnChanges(material(), [change]).writable).toEqual([change]);
    expect(minimumProblemAfter(material({ minSalePrice: 24 }), [{ ...change, to: 23 }])).not.toBeNull();
  });

  it('gives a new material its prices', () => {
    const add = (min: number) =>
      classifyMaterialColumnSheet(
        [['Item Name', 'Unit', 'Stock Type', 'Warehouse', 'Sale Price', 'Minimum Sale Price'], ['Nut', 'PCS', 'Raw Material', 'Main', 5, min]],
        [],
        lookups
      ).rows[0];
    expect(add(4)).toMatchObject({ status: 'new', newMaterial: { salePrice: 5, minSalePrice: 4 } });
    expect(add(6)).toMatchObject({ status: 'skipped', newMaterial: null });
  });

  it('reads the largest file allowed', () => {
    const saved = Array.from({ length: 5000 }, (_, index) => material({ id: `m${index}`, name: `Item ${index}` }));
    const result = classifyMaterialColumnSheet([HEADER, ...saved.map((item) => [item.id, 30, 25])], saved, lookups);
    expect(result.rows.filter((item) => item.status === 'update')).toHaveLength(5000);
  });
});
