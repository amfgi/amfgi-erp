import { nextSerialFromHighest, normalizeDocumentSerialSettings } from '@/lib/sales/documentSerialSettings';

const defaultPrefixes = {
  query: 'QR',
  quotation: 'Q',
  purchaseOrder: 'PO',
  job: 'J',
  localPurchaseOrder: 'LPO',
};

describe('document serial settings', () => {
  it('keeps a blank setting at 1 with the default tags', () => {
    expect(normalizeDocumentSerialSettings(null)).toEqual({
      query: 1,
      quotation: 1,
      purchaseOrder: 1,
      job: 1,
      localPurchaseOrder: 1,
      journal: 1,
      prefixes: defaultPrefixes,
    });
  });

  it('keeps a saved serial when the older number-only shape is stored', () => {
    expect(normalizeDocumentSerialSettings({
      query: 1234,
      quotation: '20',
      purchaseOrder: 1,
      job: 5000,
    })).toEqual({
      query: 1234,
      quotation: 20,
      purchaseOrder: 1,
      job: 5000,
      localPurchaseOrder: 1,
      journal: 1,
      prefixes: defaultPrefixes,
    });
  });

  it('stores a custom starting tag in uppercase', () => {
    expect(normalizeDocumentSerialSettings({
      query: 1,
      quotation: 1,
      purchaseOrder: 1,
      job: 8,
      prefixes: { query: 'qry', quotation: 'Q', purchaseOrder: 'po', job: 'job' },
    }).prefixes).toEqual({
      query: 'QRY',
      quotation: 'Q',
      purchaseOrder: 'PO',
      job: 'JOB',
      localPurchaseOrder: 'LPO',
    });
  });

  it('keeps a saved local purchase order tag and start number', () => {
    const settings = normalizeDocumentSerialSettings({
      localPurchaseOrder: 40,
      prefixes: { localPurchaseOrder: 'lp' },
    });
    expect(settings.localPurchaseOrder).toBe(40);
    expect(settings.prefixes.localPurchaseOrder).toBe('LP');
    expect(settings.prefixes.purchaseOrder).toBe('PO');
  });

  it('keeps a journal starting serial and ignores a blank one', () => {
    expect(normalizeDocumentSerialSettings({ journal: 80 }).journal).toBe(80);
    expect(normalizeDocumentSerialSettings({ journal: 0 }).journal).toBe(1);
  });

  it('starts at the entered serial, or after a higher number already issued', () => {
    expect(nextSerialFromHighest(0, 1234)).toBe(1234);
    expect(nextSerialFromHighest(2228, 1234)).toBe(2229);
    expect(nextSerialFromHighest(2228, 5000)).toBe(5000);
  });
});
