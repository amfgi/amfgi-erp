import { Prisma } from '@prisma/client';

const mockDb = {
  company: { findUnique: jest.fn() },
  customer: { findMany: jest.fn() },
  salesQuery: { findFirst: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
  salesWorkLog: { create: jest.fn() },
  job: { findFirst: jest.fn(), findMany: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
  $transaction: jest.fn(),
};
jest.mock('@/lib/db/prisma', () => ({ prisma: mockDb }));
jest.mock('@/lib/sales/workLog', () => ({ writeSalesWorkLog: jest.fn(), closureWorkDetail: jest.fn() }));

import { familyTotalFils } from '@/lib/customers/customerJobMoney';
import { runParentJobBulkImport } from '@/lib/import-export/runParentJobBulkImport';
import { emptyProformaDocument, prefillFromJob, syncJobReferences, type ProformaJobPrefill } from '@/lib/sales/proformaDocument';
import { salesAccess } from '@/lib/sales/access';
import { presentSalesRecord, updateSalesQuery } from '@/lib/sales/service';

type StoredJob = { id: string; parentJobId: string | null; lpoNumber: string | null; lpoValue: Prisma.Decimal | null };
let jobs: StoredJob[] = [];

const access = salesAccess({ isSuperAdmin: true });
const record = (more: Record<string, unknown> = {}) => ({
  id: 'q1', companyId: 'co', stage: 'PURCHASE_ORDER', closure: 'OPEN', quotationNumber: 'Q-1', quotationRevision: 0, poNumber: 'PO-1',
  customerLpoNumber: null, customerName: 'Acme', customer: null, options: [], jobId: null, job: null, salesmanId: 'u1',
  company: { name: 'Test Co', letterheadUrl: null, operationalSettings: null }, ...more,
}) as never;

/** The value of the parent job with its variations, as the job list shows it. */
function familyValue() {
  const value = (job: StoredJob) => ({ lpoFils: Number(job.lpoValue ?? 0) * 100, workFils: 0, lpoNumber: job.lpoNumber });
  return familyTotalFils(value(jobs[0]), jobs.slice(1).map(value));
}

beforeEach(() => {
  jest.resetAllMocks();
  mockDb.$transaction.mockImplementation((work: (tx: typeof mockDb) => unknown) => work(mockDb));
  mockDb.company.findUnique.mockResolvedValue({ operationalSettings: null });
  mockDb.customer.findMany.mockResolvedValue([{ id: 'c1', name: 'Acme' }]);
  mockDb.job.findFirst.mockImplementation(async ({ where }: { where: { id: string } }) => jobs.find((job) => job.id === where.id) ?? null);
  mockDb.job.findMany.mockImplementation(async () => jobs.filter((job) => !job.parentJobId).map((job) => ({ ...job, jobNumber: 'JOB-1', source: 'LOCAL', customerId: 'c1' })));
  mockDb.job.update.mockImplementation(async ({ where, data }: { where: { id: string }; data: Partial<StoredJob> }) => {
    jobs = jobs.map((job) => (job.id === where.id ? { ...job, ...data } : job));
    return jobs.find((job) => job.id === where.id);
  });
  mockDb.job.updateMany.mockImplementation(async ({ where, data }: {
    where: { parentJobId: string; lpoNumber?: string; lpoValue?: Prisma.Decimal; OR?: Array<{ lpoNumber: string | null }> };
    data: Partial<StoredJob>;
  }) => {
    jobs = jobs.map((job) => {
      const hit = job.parentJobId === where.parentJobId
        && (where.lpoNumber === undefined || job.lpoNumber === where.lpoNumber)
        && (where.lpoValue === undefined || Number(job.lpoValue) === Number(where.lpoValue))
        && (where.OR === undefined || where.OR.some((item) => item.lpoNumber === job.lpoNumber));
      return hit ? { ...job, ...data } : job;
    });
  });
});

describe('Customer LPO No of a sales purchase order', () => {
  const save = (customerLpoNumber?: string | null) => updateSalesQuery({ companyId: 'co', id: 'q1', userId: 'u1', access, customerLpoNumber });
  const family = (parentNumber: string | null): StoredJob[] => [
    { id: 'p', parentJobId: null, lpoNumber: parentNumber, lpoValue: new Prisma.Decimal(5000) },
    { id: 'copy', parentJobId: 'p', lpoNumber: parentNumber, lpoValue: new Prisma.Decimal(5000) },
    { id: 'extra', parentJobId: 'p', lpoNumber: null, lpoValue: new Prisma.Decimal(700) },
  ];

  it.each([['A-1', 'A-2'], [null, 'A-1'], ['A-1', '']])('changing it from %s to "%s" does not change what the job is worth', async (before, after) => {
    jobs = family(before);
    mockDb.salesQuery.findFirst.mockResolvedValue(record({ jobId: 'p', job: { id: 'p', jobNumber: 'JOB-1', lpoNumber: before } }));
    expect(familyValue()).toBe(570000);
    await save(after);
    expect(jobs.map((job) => job.lpoNumber)).toEqual([after || null, after || null, null]);
    expect(familyValue()).toBe(570000);
  });

  it('is stored blank as nothing, and never as our own PO number', async () => {
    jobs = [];
    mockDb.salesQuery.findFirst.mockResolvedValue(record());
    await save('   ');
    expect(mockDb.salesQuery.update.mock.calls[0][0].data).toEqual({ customerLpoNumber: null });
    expect(mockDb.job.update).not.toHaveBeenCalled();
  });

  it('is left alone when it is not sent', async () => {
    jobs = family('A-1');
    mockDb.salesQuery.findFirst.mockResolvedValue(record({ jobId: 'p', job: { id: 'p', jobNumber: 'JOB-1', lpoNumber: 'A-1' } }));
    await save(undefined);
    expect(mockDb.salesQuery.update.mock.calls[0][0].data).toEqual({});
    expect(mockDb.job.update).not.toHaveBeenCalled();
  });

  it('shows the number of the job once there is one', () => {
    expect(presentSalesRecord(record({ customerLpoNumber: 'A-1' }), 'AED').customerLpoNumber).toBe('A-1');
    expect(presentSalesRecord(record({ customerLpoNumber: 'A-1', job: { id: 'p', jobNumber: 'JOB-1', lpoNumber: 'A-9' } }), 'AED').customerLpoNumber).toBe('A-9');
  });

  it('follows a new number from the Excel import of parent jobs', async () => {
    jobs = family('A-1');
    const row = { id: 'p', jobNumber: 'JOB-1', customerName: 'Acme', lpoNumber: 'A-2' };
    const result = await runParentJobBulkImport(mockDb as never, { companyId: 'co', userId: 'u1', jobSourceMode: 'HYBRID', newRows: [], updateRows: [row as never] });
    expect(result.updated).toBe(1);
    expect(jobs.map((job) => job.lpoNumber)).toEqual(['A-2', 'A-2', null]);
    expect(familyValue()).toBe(570000);
  });
});

describe('LPO No on a proforma', () => {
  const source = (more: Partial<ProformaJobPrefill> = {}): ProformaJobPrefill =>
    ({ jobNumber: 'JOB-1', lpoNumber: '', quotationNumber: '', projectName: '', projectDetails: '', site: '', contactPerson: '', items: [], ...more }) as ProformaJobPrefill;

  it('is the customer number of the job, with our job number as W.O No', () => {
    expect(prefillFromJob(emptyProformaDocument(), source({ lpoNumber: 'A-1' }))).toMatchObject({ woNumber: 'JOB-1', lpoNumber: 'A-1' });
  });

  it('stays empty when the job has none, also after another job was chosen', () => {
    expect(prefillFromJob(emptyProformaDocument(), source())).toMatchObject({ woNumber: 'JOB-1', lpoNumber: '' });
    const first = source({ lpoNumber: 'A-1' });
    const filled = prefillFromJob(emptyProformaDocument(), first);
    expect(syncJobReferences(filled, [first], [source({ jobNumber: 'JOB-2' })])).toMatchObject({ woNumber: 'JOB-2', lpoNumber: '' });
  });
});
