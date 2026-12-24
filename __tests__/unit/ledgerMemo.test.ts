import {
  billMemo,
  customerChequeClearedMemo,
  customerPaymentMemo,
  depositMemo,
  invoiceMemo,
  memoText,
  reversalMemo,
  stockMemo,
  supplierPaymentMemo,
} from '@/lib/accounting/ledgerMemo';

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const invoice = { number: 'INV-105', href: '/sales/invoices/form?id=i1' };
const bill = { number: 'GR-0021', href: '/accounting/pay-bill?receipt=GR-0021', supplierInvoiceNumber: '889' };

describe('ledger memo', () => {
  it('names the invoice, the customer and the day, with the number as the link', () => {
    expect(invoiceMemo({ invoice, customer: 'Al Noor', date: day('2026-12-20') })).toEqual([
      { text: 'Invoice ' },
      { text: 'INV-105', href: invoice.href },
      { text: ' issued to Al Noor on 20 Dec 2026' },
    ]);
  });

  it('says how a customer paid', () => {
    const payment = { party: 'Al Noor', documents: [invoice], date: day('2026-12-22') };
    expect(memoText(customerPaymentMemo({ ...payment, method: 'CHEQUE', account: null, cheque: { number: '4512', date: day('2026-12-25') } })))
      .toBe('Payment received by cheque 4512 (cheque date 25 Dec 2026) from Al Noor for invoice INV-105 on 22 Dec 2026');
    expect(memoText(customerPaymentMemo({ ...payment, method: 'CASH', account: 'Bank:Petty cash', cheque: null })))
      .toBe('Payment received in cash into Bank:Petty cash from Al Noor for invoice INV-105 on 22 Dec 2026');
  });

  it('says how a supplier was paid and for which bill', () => {
    expect(memoText(supplierPaymentMemo({ method: 'DEPOSIT', account: 'Bank:ABC Bank', cheque: null, party: 'Asif Ali', documents: [bill], date: day('2026-12-23') })))
      .toBe('Payment made by bank transfer from Bank:ABC Bank to Asif Ali for bill GR-0021 (supplier invoice 889) on 23 Dec 2026');
    expect(memoText(billMemo({ bill, supplier: 'Asif Ali', date: day('2026-12-18') })))
      .toBe('Bill GR-0021 (supplier invoice 889) from Asif Ali on 18 Dec 2026');
  });

  it('links every invoice one cheque paid', () => {
    const parts = customerChequeClearedMemo({
      number: '4512', party: 'Al Noor', bank: 'Bank:ABC Bank', documents: [invoice, { number: 'INV-106', href: '/x' }], date: day('2026-12-26'),
    });
    expect(memoText(parts)).toBe('Cheque 4512 from Al Noor cleared into Bank:ABC Bank for invoices INV-105, INV-106 on 26 Dec 2026');
    expect(parts.filter((part) => part.href).map((part) => part.text)).toEqual(['INV-105', 'INV-106']);
  });

  it('starts a reversal with what happened and keeps the links', () => {
    const parts = reversalMemo('BOUNCED', day('2026-12-27'), invoiceMemo({ invoice, customer: 'Al Noor', date: day('2026-12-20') }));
    expect(memoText(parts)).toBe('Cheque bounced on 27 Dec 2026: Invoice INV-105 issued to Al Noor on 20 Dec 2026');
    expect(parts[1]).toEqual({ text: 'INV-105', href: invoice.href });
  });

  it('describes deposits and stock', () => {
    const deposit = { bank: 'Bank:ABC Bank', customer: 'Al Noor', invoices: [invoice], adjustmentFils: 0, date: day('2026-12-23') };
    expect(memoText(depositMemo(deposit)))
      .toBe('Petty cash deposited to Bank:ABC Bank on 23 Dec 2026, received from Al Noor for invoice INV-105');
    expect(memoText(depositMemo({ ...deposit, customer: '2 customers', invoices: [invoice, { number: 'INV-106' }], adjustmentFils: 700 })))
      .toBe('Petty cash deposited to Bank:ABC Bank on 23 Dec 2026, received from 2 customers for invoices INV-105, INV-106, with 7.00 adjustment added from petty cash');
    expect(memoText(depositMemo({ ...deposit, adjustmentFils: -300 }))).toMatch(/invoice INV-105, with 3\.00 adjustment kept in petty cash$/);
    expect(memoText(stockMemo({ what: 'Stock issued', material: 'Resin', document: { word: 'invoice', document: invoice }, date: day('2026-12-23') })))
      .toBe('Stock issued: Resin for invoice INV-105 on 23 Dec 2026');
    expect(memoText(stockMemo({ what: 'Opening stock', date: day('2026-12-01') }))).toBe('Opening stock on 1 Dec 2026');
  });
});
