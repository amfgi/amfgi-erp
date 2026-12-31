import { Prisma } from '@prisma/client';

import { loadCustomerJobs } from '@/lib/customers/loadCustomerJobs';
import { sumJobMoney } from '@/lib/customers/customerJobMoney';
import { jobListOrderBy, parseJobListSort } from '@/lib/jobs/jobListSort';
import { loadJobFamilyMoney, type MoneyJob } from '@/lib/jobs/loadJobFamilyMoney';

const dec = (value: number) => new Prisma.Decimal(value);

function job(id: string, more: Partial<MoneyJob> = {}): MoneyJob {
  return { id, customerId: 'c1', parentJobId: null, lpoNumber: null, lpoValue: null, jobWorkValue: null, ...more };
}

function invoice(jobs: MoneyJob[], more: Record<string, unknown> = {}) {
  return {
    status: 'ISSUED',
    subtotal: dec(1000),
    vatAmount: dec(50),
    receivableAccountId: 'acc',
    paymentJournalEntryId: null,
    job: null,
    jobs: jobs.map((item) => ({ job: { ...item, jobNumber: item.id, variations: [], parentJob: null } })),
    salesQuery: null,
    receipts: [],
    ...more,
  };
}

function load(jobs: MoneyJob[], invoices: unknown[], canViewDue = true) {
  const findMany = jest.fn().mockResolvedValue(invoices);
  const run = loadJobFamilyMoney({ salesInvoice: { findMany } } as never, { companyId: 'co', jobs, canViewDue });
  return { run, findMany };
}

describe('loadJobFamilyMoney', () => {
  it('adds a variation with its own LPO value to the parent, but not a copy of the parent', async () => {
    const parent = job('p', { lpoValue: dec(5000), lpoNumber: 'LPO-1' });
    const money = await load([
      parent,
      job('copy', { parentJobId: 'p', lpoValue: dec(5000), lpoNumber: 'LPO-1' }),
      job('extra', { parentJobId: 'p', lpoValue: dec(700), lpoNumber: 'LPO-2' }),
    ], []).run;
    expect(money.get('p')).toEqual({ valueFils: 570000, invoicedFils: 0, dueFils: 0 });
    expect(money.get('copy')?.valueFils).toBeNull();
    expect(money.get('extra')).toEqual({ valueFils: 70000, invoicedFils: null, dueFils: null });
  });

  it('counts issued invoices less receipts, and leaves drafts out', async () => {
    const parent = job('p', { jobWorkValue: dec(2000) });
    const money = await load([parent], [
      invoice([parent], { receipts: [{ amount: dec(300), receiptDate: new Date() }] }),
      invoice([parent], { status: 'DRAFT', receivableAccountId: null }),
    ]).run;
    expect(money.get('p')).toEqual({ valueFils: 200000, invoicedFils: 105000, dueFils: 75000 });
  });

  it('puts an invoice made on a variation on the parent job', async () => {
    const parent = job('p', { lpoValue: dec(1000) });
    const variation = job('v', { parentJobId: 'p' });
    const row = invoice([], {
      job: { ...variation, jobNumber: 'v', variations: [], parentJob: { ...parent, jobNumber: 'p', variations: [variation] } },
    });
    const money = await load([parent, variation], [row]).run;
    expect(money.get('p')?.dueFils).toBe(105000);
    expect(money.get('v')?.dueFils).toBeNull();
  });

  it('shares an invoice for several jobs, also when one is not in the list', async () => {
    const parent = job('p', { lpoValue: dec(1000) });
    const other = job('other', { lpoValue: dec(3000) });
    const money = await load([parent], [invoice([parent, other])]).run;
    expect(money.get('p')?.dueFils).toBe(26250);
    expect(money.has('other')).toBe(false);
  });

  it('does not read invoices for a user who may not see payments', async () => {
    const { run, findMany } = load([job('p', { lpoValue: dec(10) })], [], false);
    expect((await run).get('p')).toEqual({ valueFils: 1000, invoicedFils: null, dueFils: null });
    expect(findMany).not.toHaveBeenCalled();
  });
});

describe('the job list and the Jobs tab of the customer', () => {
  it('show the same value, invoiced and due', async () => {
    const parent = job('p', { lpoValue: dec(5000), lpoNumber: 'LPO-1', jobWorkValue: dec(4000) });
    const other = job('o', { jobWorkValue: dec(1500) });
    const variations = [
      job('copy', { parentJobId: 'p', lpoValue: dec(5000), lpoNumber: 'LPO-1' }),
      job('extra', { parentJobId: 'p', lpoValue: dec(700), lpoNumber: 'LPO-2' }),
    ];
    const jobs = [parent, other, ...variations];
    const details = { id: 'i', customerId: 'c1', invoiceNumber: 'INV-1', proformaNumber: null, kind: 'INVOICE', invoiceDate: new Date('2026-12-01'), paymentJournal: null };
    const rows = [
      invoice([{ ...parent, variations } as never, other], { ...details, receipts: [{ amount: dec(333.33), receiptDate: new Date('2026-12-05') }] }),
      invoice([other], { ...details, id: 'j', subtotal: dec(99.99), vatAmount: dec(5) }),
    ];
    // The invoice helper leaves variations empty, so the parent gets its own here.
    (rows[0].jobs[0].job as { variations: unknown }).variations = variations;
    const list = await load(jobs, rows).run;
    const db = { job: { findMany: async () => jobs.map((item) => ({ ...item, jobNumber: item.id, executionProgressPercent: 0 })) }, salesInvoice: { findMany: async () => rows } };
    const tab = await loadCustomerJobs(db as never, { companyId: 'co', customerId: 'c1', canViewTotals: true, canViewCosts: false, canViewMoney: true, canOpenInvoices: false });
    for (const id of ['p', 'o']) {
      const total = tab.jobs.find((row) => row.id === id)!.totalFils;
      const sums = sumJobMoney(total, tab.invoices!.filter((row) => row.counted).flatMap((row) => row.shares.filter((share) => share.jobId === id)));
      expect(list.get(id)).toEqual({ valueFils: total, invoicedFils: sums.invoicedFils, dueFils: sums.dueFils });
    }
    expect(list.get('p')?.valueFils).toBe(570000);
    expect(list.get('p')!.dueFils! + list.get('o')!.dueFils!).toBe(105000 - 33333 + 10499);
    expect(tab.unlinkedDueFils).toBe(0);
  });
});

describe('job list sort', () => {
  it('falls back to newest first', () => {
    expect(parseJobListSort('nope')).toBe('NEWEST');
    expect(parseJobListSort('CUSTOMER')).toBe('CUSTOMER');
  });

  it('puts jobs without a start date last', () => {
    expect(jobListOrderBy('START_DATE')).toEqual([{ startDate: { sort: 'asc', nulls: 'last' } }, { jobNumber: 'asc' }]);
  });
});
