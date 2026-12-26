import { chequeFileName, chequeTable, type ChequeExportRow } from '@/lib/accounting/chequeExport';

function cheque(type: ChequeExportRow['type'], amountFils: number): ChequeExportRow {
  return { issueDate: '2026-12-14', type, chequeNumber: '0034', party: 'Party', invoiceNumber: 'INV-1', bank: 'BANK', amountFils, status: 'Pending' };
}

describe('cheque export', () => {
  it('adds up the rows in the order of the file', () => {
    const table = chequeTable({ rows: [cheque('PAYABLE', 298_410), cheque('PAYABLE', 695_310)] });
    expect(table.headers.slice(6)).toEqual(['Amount', 'Cumulative sum', 'Status']);
    expect(table.rows.map((row) => row[7])).toEqual(['2,984.10', '9,937.20']);
  });

  it('keeps payable and receivable sums apart', () => {
    const table = chequeTable({ rows: [cheque('PAYABLE', 100), cheque('RECEIVABLE', 250), cheque('PAYABLE', 300)] });
    expect(table.headers.slice(6)).toEqual(['Amount', 'Cumulative payable', 'Cumulative receivable', 'Status']);
    expect(table.money).toEqual([[100, 100, 0], [250, 100, 250], [300, 400, 250]]);
  });

  it('names the status in the file name only when one is chosen', () => {
    expect(chequeFileName({ typeFilter: 'Payable', statusFilter: 'Pending', date: '2026-12-26' }, 'pdf')).toBe('Cheques Payable Pending 2026-12-26.pdf');
    expect(chequeFileName({ typeFilter: 'All', statusFilter: 'All', date: '2026-12-26' }, 'xlsx')).toBe('Cheques All 2026-12-26.xlsx');
  });
});
