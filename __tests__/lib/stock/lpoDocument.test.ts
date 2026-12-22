import {
  documentFromLpo,
  emptyLpoDocument,
  emptyLpoRow,
  linesFromLpoDocument,
  linkLpoMaterial,
  LPO_SHIP_TO,
  lpoAmountWords,
  lpoSheetProblem,
  lpoTotals,
  readLpoDocument,
  unlinkLpoMaterial,
  type LpoDocument,
} from '@/lib/stock/lpoDocument';

function sheet(rows: Array<Partial<ReturnType<typeof emptyLpoRow>>>, includeVat = true): LpoDocument {
  return { ...emptyLpoDocument({ date: '2026-11-02' }), includeVat, rows: rows.map((row) => ({ ...emptyLpoRow(), ...row })) };
}

const tank = { materialId: 'mat1', warehouseId: 'wh1', quantity: '1', unitPrice: '4032' };
const smallTank = { materialId: 'mat2', warehouseId: 'wh1', quantity: '2', unitPrice: '2650' };

describe('LPO sheet totals', () => {
  it('adds VAT on the subtotal, as the reference LPO does', () => {
    expect(lpoTotals(sheet([tank, smallTank]), 500)).toEqual({ subtotalFils: 933200, vatFils: 46660, totalFils: 979860 });
  });

  it('leaves VAT out when it is switched off', () => {
    expect(lpoTotals(sheet([tank], false), 500)).toEqual({ subtotalFils: 403200, vatFils: 0, totalFils: 403200 });
  });

  it('writes the total in words', () => {
    expect(lpoAmountWords(979860)).toBe('Nine Thousand Seven Hundred Ninety Eight and Sixty Fils Only');
  });
});

describe('LPO sheet rows', () => {
  it('turns item rows into lines and skips text rows', () => {
    const document = sheet([{ description: 'Panels only' }, tank, { ...smallTank, quantityUomId: 'uom1' }]);
    expect(lpoSheetProblem(document)).toBeNull();
    expect(linesFromLpoDocument(document)).toEqual([
      { materialId: 'mat1', quantity: 1, quantityUomId: null, unitCost: 4032, warehouseId: 'wh1' },
      { materialId: 'mat2', quantity: 2, quantityUomId: 'uom1', unitCost: 2650, warehouseId: 'wh1' },
    ]);
  });

  it('says what is missing before it saves', () => {
    expect(lpoSheetProblem(sheet([{ quantity: '3', unitPrice: '30' }]))).toMatch(/Row 1: type the item name and pick the material/);
    expect(lpoSheetProblem(sheet([{ ...tank, warehouseId: '' }]))).toBe('Choose the warehouse to receive into');
    expect(lpoSheetProblem(sheet([tank, tank]))).toMatch(/already on the LPO/);
    expect(lpoSheetProblem(sheet([{}]))).toMatch(/at least one item/);
  });
});

describe('ship to', () => {
  it('starts an Al Muraqib LPO with the fixed delivery address', () => {
    const document = emptyLpoDocument({ company: { name: 'Almuraqib Fiber Glass Industry LLC', address: 'P.O. Box 123456, Dubai' } });
    expect(document.shipTo).toBe(LPO_SHIP_TO);
    expect(LPO_SHIP_TO).toContain('Plot#812 Al Bataeh, P.O.Box:2719, Sharjah');
  });

  it('gives another company the address on its profile', () => {
    const document = emptyLpoDocument({ company: { name: 'Other Company LLC', address: 'Dubai', phone: '04 000 0000' } });
    expect(document.shipTo).toBe('<b>Other Company LLC</b><br>Dubai<br>Tel: 04 000 0000');
  });
});

describe('one warehouse per LPO', () => {
  it('sends every line to the LPO warehouse', () => {
    const document = { ...sheet([{ ...tank, warehouseId: '' }, { ...smallTank, warehouseId: 'old' }]), warehouseId: 'main' };
    expect(lpoSheetProblem(document)).toBeNull();
    expect(linesFromLpoDocument(document).map((line) => line.warehouseId)).toEqual(['main', 'main']);
  });
});

describe('linking a material from the suggestions', () => {
  it('puts the material name on the first line and keeps the spec lines', () => {
    const document = sheet([{ description: 'grp tank<br>Size: 2X2X1<br>BRAND: COLEX', quantity: '1' }]);
    const linked = linkLpoMaterial({ ...document, warehouseId: '' }, document.rows[0].id, { id: 'mat1', name: 'GRP Panel Tank', unit: 'ea', warehouseId: 'wh1', unitPrice: '4032' });
    expect(linked.rows[0]).toMatchObject({ materialId: 'mat1', materialName: 'GRP Panel Tank', unit: 'ea', unitPrice: '4032', description: 'GRP Panel Tank<br>Size: 2X2X1<br>BRAND: COLEX' });
    expect(linked.warehouseId).toBe('wh1');
    expect(unlinkLpoMaterial(linked, document.rows[0].id).rows[0]).toMatchObject({ materialId: '', description: 'GRP Panel Tank<br>Size: 2X2X1<br>BRAND: COLEX' });
  });
});

describe('reading a saved sheet', () => {
  it('keeps the links and cleans the text', () => {
    const document = sheet([{ ...tank, description: 'Tank<script>x</script>' }]);
    const read = readLpoDocument(JSON.parse(JSON.stringify(document)));
    expect(read?.rows[0].materialId).toBe('mat1');
    expect(read?.rows[0].description).not.toContain('<script');
    expect(readLpoDocument({ kind: 'proforma', rows: [], columns: [] })).toBeNull();
  });

  it('builds a sheet for an LPO saved before the editor', () => {
    const document = documentFromLpo({
      orderDate: '2026-11-02T00:00:00.000Z',
      expectedDate: null,
      notes: 'Deliver to gate 2',
      includeTax: true,
      supplierName: 'COLEX TANKS TRADING LLC',
      supplier: { name: 'COLEX TANKS TRADING LLC', city: 'Ajman', trnNumber: '100508297700003' },
      company: { name: 'Al Muraqib', address: 'Sharjah' },
      lines: [{ materialId: 'mat1', materialName: 'GRP Tank', unit: 'ea', quantity: 1, quantityUomId: null, unitCost: 4032, warehouseId: 'wh1' }],
    });
    expect(document.date).toBe('2026-11-02');
    expect(document.supplier.trn).toBe('100508297700003');
    expect(document.warehouseId).toBe('wh1');
    expect(document.sections[0].body).toBe('Deliver to gate 2');
    expect(linesFromLpoDocument(document)).toEqual([{ materialId: 'mat1', quantity: 1, quantityUomId: null, unitCost: 4032, warehouseId: 'wh1' }]);
  });
});
