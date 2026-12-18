import {
  contactWithPhone,
  defaultNote,
  emptyProformaDocument,
  filsInWords,
  fixedColumn,
  prefillFromJob,
  proformaTotals,
  readNumber,
  readProformaDocument,
  setPaymentShown,
  syncJobPayments,
  type ProformaDocument,
} from '@/lib/sales/proformaDocument';

const first = { key: 'receipt:a', date: '2026-12-10', amountFils: 500000 };
const second = { key: 'receipt:b', date: '2026-12-12', amountFils: 125050 };

function sheet(): ProformaDocument {
  return emptyProformaDocument({ date: '2026-12-18' });
}

describe('typed proforma numbers', () => {
  it('reads thousands separators and a trailing percent sign', () => {
    expect(readNumber('1,250.50')).toBe(1250.5);
    expect(readNumber('30%')).toBe(30);
    expect(readNumber('30 %')).toBe(30);
    expect(readNumber('')).toBeNull();
    expect(readNumber('abc')).toBeNull();
  });

  it('bills the typed percent when the sign is included', () => {
    const document = {
      ...sheet(),
      includeVat: false,
      columns: [...sheet().columns, fixedColumn('percent')],
      rows: [{ ...sheet().rows[0], description: 'Tray', quantity: '1', unitPrice: '100', percent: '30%' }],
    };
    expect(proformaTotals(document, 500).subtotalFils).toBe(3_000);
  });
});

describe('sample proforma wording', () => {
  it('writes the amount in capitals without a dirhams prefix', () => {
    expect(filsInWords(651_000)).toBe('SIX THOUSAND FIVE HUNDRED TEN ONLY');
    expect(filsInWords(1_569_801)).toBe('FIFTEEN THOUSAND SIX HUNDRED NINETY EIGHT AND ONE FILS ONLY');
  });

  it('asks for payment in the sample note', () => {
    expect(defaultNote(651_000)).toBe(
      'Please release the payment Amount AED6510.00/- (SIX THOUSAND FIVE HUNDRED TEN ONLY) as per the LPO payment terms.',
    );
  });

  it('puts a phone on the contact line and leaves a numbered name alone', () => {
    expect(contactWithPhone('Mr. Asif', '0506032978')).toBe('Mr. Asif, 0506032978');
    expect(contactWithPhone('Ali, 0501111111', '0506032978')).toBe('Ali, 0501111111');
  });
});

describe('job payments on the proforma sheet', () => {
  it('adds a row for each recorded payment and keeps typed rows', () => {
    const typed = { ...sheet(), deductions: [{ id: 't1', label: 'Less: Retention', amount: '100' }] };
    const next = syncJobPayments(typed, [first, second]);
    expect(next.deductions.map((row) => [row.source ?? '', row.amount])).toEqual([
      ['', '100'],
      ['receipt:a', '5000.00'],
      ['receipt:b', '1250.50'],
    ]);
    expect(next.deductions[1].label).toBe('PAYMENT RECEIVED ON DATED 10-12-2026');
  });

  it('gives back the same sheet when nothing changed, so reloading does not save', () => {
    const synced = syncJobPayments(sheet(), [first]);
    expect(syncJobPayments(synced, [first])).toBe(synced);
  });

  it('drops a voided payment and follows a changed amount', () => {
    const synced = syncJobPayments(sheet(), [first, second]);
    const next = syncJobPayments(synced, [{ ...second, amountFils: 100000 }]);
    expect(next.deductions.map((row) => [row.source, row.amount])).toEqual([['receipt:b', '1000.00']]);
  });

  it('keeps a removed payment off until it is shown again', () => {
    const synced = syncJobPayments(sheet(), [first, second]);
    const hidden = setPaymentShown(synced, first, false);
    expect(hidden.skippedPayments).toEqual(['receipt:a']);
    expect(syncJobPayments(hidden, [first, second]).deductions.map((row) => row.source)).toEqual(['receipt:b']);
    const shown = setPaymentShown(hidden, first, true);
    expect(shown.skippedPayments).toBeUndefined();
    expect(shown.deductions.map((row) => row.source).sort()).toEqual(['receipt:a', 'receipt:b']);
  });

  it('takes payments off the grand total', () => {
    const document = syncJobPayments({ ...sheet(), includeVat: false, rows: [{ ...sheet().rows[0], description: 'Tray', quantity: '1', unitPrice: '10000' }] }, [first]);
    expect(proformaTotals(document, 500).grandFils).toBe(500000);
  });

  it('keeps the payment link and the skipped list through a save', () => {
    const hidden = setPaymentShown(syncJobPayments(sheet(), [first, second]), first, false);
    const read = readProformaDocument(JSON.parse(JSON.stringify(hidden)));
    expect(read?.deductions.map((row) => row.source)).toEqual(['receipt:b']);
    expect(read?.skippedPayments).toEqual(['receipt:a']);
  });
});

describe('job prefill', () => {
  const job = {
    jobNumber: 'J-100',
    lpoNumber: 'PO-7',
    quotationNumber: 'QT26-0004',
    projectName: 'Tower A',
    projectDetails: 'Cable trays',
    site: 'Sharjah',
    contactPerson: 'Ali',
    items: [{ item: 'FRP Tray', description: '300mm', quantity: 12, unitPrice: 85.75 }],
  };

  it('fills job details and the quoted items into an empty sheet', () => {
    const next = prefillFromJob(sheet(), job);
    expect(next.woNumber).toBe('J-100');
    expect(next.lpoNumber).toBe('PO-7');
    expect(next.project).toBe('Tower A<br>Cable trays<br>Sharjah');
    expect(next.customer.contact).toBe('Ali');
    expect(next.customer.phone).toBe('');
    expect(next.infoRows.map((row) => [row.label, row.value])).toEqual([['Quotation No', 'QT26-0004']]);
    expect(next.rows.map((row) => [row.description, row.quantity, row.unitPrice])).toEqual([['FRP Tray<br>300mm', '12', '85.75']]);
  });

  it('keeps the customer phone when the job contact has none', () => {
    const current = {
      ...sheet(),
      customer: { ...sheet().customer, contact: 'Mr. Asif, 0506032978', phone: '' },
    };
    const next = prefillFromJob(current, job);
    expect(next.customer.contact).toBe('Ali, 0506032978');
    expect(next.customer.phone).toBe('');
  });

  it('leaves typed items alone', () => {
    const typed = { ...sheet(), rows: [{ ...sheet().rows[0], description: 'My row', quantity: '1', unitPrice: '5' }] };
    expect(prefillFromJob(typed, job).rows[0].description).toBe('My row');
  });
});
