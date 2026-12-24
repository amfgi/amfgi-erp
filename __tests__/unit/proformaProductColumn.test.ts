import { productLabel, visibleMaterialName } from '@/lib/materials/materialNames';
import { matchMaterial } from '@/lib/materials/matchMaterial';
import { sortMaterialsByProductPriority } from '@/lib/pagination/materialSearchRelevance';
import {
  emptyProformaDocument,
  emptyProformaRow,
  keptColumnWidths,
  linesFromDocument,
  paperColumns,
  proformaColumnWidths,
  readProformaDocument,
  rowMaterialId,
  withJobItems,
  withPickedMaterial,
  withProduct,
} from '@/lib/sales/proformaDocument';

const material = { id: 'm1', name: 'GRP Resin', ids: '12', externalItemName: 'Resin <A>', description: 'Drum' };

describe('material names on a sheet', () => {
  it('Product goes by IDs, item name, external name, description', () => {
    expect(productLabel(material)).toBe('12');
    expect(productLabel({ ...material, ids: ' ' })).toBe('GRP Resin');
    expect(productLabel({ name: '', externalItemName: 'X', description: 'D' })).toBe('X');
    expect(productLabel({ name: '', description: 'D' })).toBe('D');
  });
  it('shows one ID of several: the one searched for, else the first', () => {
    const several = { ...material, ids: 'FG-101, RS-20; ab7\nFG-1010' };
    expect(productLabel(several, 'rs')).toBe('RS-20');
    expect(productLabel(several, 'fg-1010')).toBe('FG-1010');
    expect(productLabel(several, 'resin')).toBe('FG-101');
    expect(productLabel(several)).toBe('FG-101');
    expect(productLabel({ ...material, ids: ' , ' }, 'x')).toBe('GRP Resin');
    const row = withPickedMaterial(emptyProformaRow(), several, 'rs');
    expect(row.product).toBe('RS-20');
    expect(rowMaterialId(row)).toBe('m1');
  });
  it('the description goes by external name, item name, description', () => {
    expect(visibleMaterialName(material)).toBe('Resin <A>');
    expect(visibleMaterialName({ ...material, externalItemName: null })).toBe('GRP Resin');
    expect(visibleMaterialName({ name: '', description: 'D' })).toBe('D');
  });
});

describe('search order', () => {
  it('puts an IDs match first, then name, external name and description', () => {
    const rows = [
      { name: 'd', description: 'has ab-1' },
      { name: 'c', externalItemName: 'ab-1' },
      { name: 'ab-1' },
      { name: 'z', ids: 'QQ, AB-1' },
    ];
    expect(sortMaterialsByProductPriority(rows, 'ab-1').map((row) => row.name)).toEqual(['z', 'ab-1', 'c', 'd']);
  });
});

describe('a picked product', () => {
  const picked = withPickedMaterial({ ...emptyProformaRow(), description: 'old<br>20 kg drum', quantity: '2', unitPrice: '10' }, material);

  it('fills Product and the first line of the description', () => {
    expect(picked).toMatchObject({ product: '12', description: 'Resin &lt;A&gt;<br>20 kg drum', materialId: 'm1' });
  });
  it('stays linked when the description is rewritten, through saving', () => {
    const saved = readProformaDocument(JSON.parse(JSON.stringify({ ...emptyProformaDocument(), rows: [{ ...picked, description: 'My own words' }] })))!;
    expect(saved.rows[0].product).toBe('12');
    expect(linesFromDocument(saved)[0]).toMatchObject({ item: 'My own words', materialId: 'm1' });
  });
  it('lets go when Product says something else or is emptied', () => {
    expect(rowMaterialId(withProduct(picked, '123'))).toBeNull();
    expect(withProduct(picked, '')).not.toHaveProperty('materialId');
  });
});

describe('the material a quoted item stands for', () => {
  const stock = [
    { ...material, unit: 'kg', ids: 'FG-101, RS-20' },
    { id: 'm2', name: 'Gelcoat White', ids: 'GC1', externalItemName: 'Gelcoat', description: 'Coat', unit: 'kg' },
    { id: 'm3', name: 'Gelcoat Clear', externalItemName: 'Gelcoat', unit: 'kg' },
  ];
  it('is found by ID, name, external name or an ID inside the text', () => {
    expect(matchMaterial('rs-20', stock)).toEqual({ id: 'm1', product: 'RS-20', unit: 'kg' });
    expect(matchMaterial(' GRP  resin ', stock)).toMatchObject({ id: 'm1', product: 'FG-101' });
    expect(matchMaterial('Resin <A>', stock)?.id).toBe('m1');
    expect(matchMaterial('Supply of resin (RS-20) at site', stock)).toMatchObject({ id: 'm1', product: 'RS-20' });
  });
  it('is left out when unclear', () => {
    expect(matchMaterial('Gelcoat', stock)).toBeNull();
    expect(matchMaterial('GRP Resin lining work', stock)).toBeNull();
    expect(matchMaterial('Tank RS-200', stock)).toBeNull();
    expect(matchMaterial('Swap RS-20 of m2', [...stock, { ...stock[0], id: 'm4' }])).toBeNull();
    expect(matchMaterial('', stock)).toBeNull();
  });
  it('is linked on the row, with the words and price of the quotation', () => {
    const filled = withJobItems(emptyProformaDocument(), [{ item: 'grp resin', description: '', quantity: 5, unitPrice: 40, material: matchMaterial('grp resin', stock) }]);
    expect(filled.rows[0]).toMatchObject({ product: 'FG-101', description: 'grp resin', unit: 'kg', quantity: '5', unitPrice: '40.00' });
    expect(rowMaterialId(filled.rows[0])).toBe('m1');
  });
});

describe('the Product column', () => {
  it('is added to older sheets on the left of the description, with the linked name', () => {
    const older = {
      ...emptyProformaDocument(),
      columns: emptyProformaDocument().columns.filter((column) => column.kind !== 'product'),
      rows: [{ id: 'r1', description: 'GRP Resin white', unit: '', quantity: '1', unitPrice: '5', percent: '100', extras: {}, materialId: 'm1', materialName: 'GRP Resin' }],
    };
    const read = readProformaDocument(older)!;
    expect(read.columns.map((column) => column.kind).slice(0, 3)).toEqual(['sl', 'product', 'description']);
    expect(read.rows[0].product).toBe('GRP Resin');
    expect(rowMaterialId(read.rows[0])).toBe('m1');
  });
  it('is empty on items brought from a job, and the material picked later links them', () => {
    const filled = withJobItems(emptyProformaDocument(), [{ item: 'GRP lining', description: 'Two layers', quantity: 5, unitPrice: 40 }]);
    expect(filled.rows[0].product).toBe('');
    const row = withPickedMaterial(filled.rows[0], material);
    expect(row).toMatchObject({ product: '12', quantity: '5', unitPrice: '40.00', description: 'Resin &lt;A&gt;<br>Two layers' });
    expect(rowMaterialId(row)).toBe('m1');
  });
  it('is off the paper and leaves every other column as wide', () => {
    const document = { ...emptyProformaDocument(), widths: { sl: 7, description: 40, unit: 8, quantity: 12, unitPrice: 15, total: 18 } };
    const shown = proformaColumnWidths(document);
    const paper = proformaColumnWidths({ ...document, columns: paperColumns(document.columns) });
    expect(paper).not.toHaveProperty('product');
    expect(paper.description).toBeCloseTo(shown.description + shown.product);
    expect(paper.total).toBeCloseTo(shown.total);
    expect(Object.values(shown).reduce((sum, value) => sum + value, 0)).toBeCloseTo(100);
    expect(proformaColumnWidths({ ...document, widths: keptColumnWidths(shown) })).toEqual(expect.objectContaining({ product: expect.closeTo(shown.product), description: expect.closeTo(shown.description) }));
  });
});
