import { cleanLpoNumber, followJobLpoNumber } from '@/lib/jobs/jobLpoNumber';

function fakeTx(lpoValue: number | null = null) {
  const calls: Array<{ table: string; args: unknown }> = [];
  const updateMany = (table: string) => async (args: unknown) => { calls.push({ table, args }); return { count: 1 }; };
  return { calls, tx: { salesQuery: { updateMany: updateMany('salesQuery') }, job: { updateMany: updateMany('job'), findFirst: async () => ({ lpoValue }) } } as never };
}

describe('customer LPO number', () => {
  it('stores a blank number as nothing', () => {
    expect(cleanLpoNumber('  LPO-55 ')).toBe('LPO-55');
    expect(cleanLpoNumber('   ')).toBeNull();
    expect(cleanLpoNumber(null)).toBeNull();
  });

  it('updates the purchase order and only the variations with the old number', async () => {
    const { calls, tx } = fakeTx();
    await followJobLpoNumber(tx, { companyId: 'c', jobId: 'j', previous: 'A-1', next: 'A-2' });
    expect(calls).toEqual([
      { table: 'salesQuery', args: { where: { companyId: 'c', jobId: 'j' }, data: { customerLpoNumber: 'A-2' } } },
      { table: 'job', args: { where: { companyId: 'c', parentJobId: 'j', lpoNumber: 'A-1' }, data: { lpoNumber: 'A-2' } } },
    ]);
  });

  it('gives the first number of a job to variations that are a copy of it, so their value is not added on top', async () => {
    const { calls, tx } = fakeTx(5000);
    await followJobLpoNumber(tx, { companyId: 'c', jobId: 'j', previous: null, next: 'A-1' });
    expect(calls[1]).toEqual({
      table: 'job',
      args: {
        where: { companyId: 'c', parentJobId: 'j', lpoValue: 5000, OR: [{ lpoNumber: null }, { lpoNumber: '' }] },
        data: { lpoNumber: 'A-1' },
      },
    });
  });

  it('leaves variations alone when the job had no number and no value, and does nothing when unchanged', async () => {
    const first = fakeTx();
    await followJobLpoNumber(first.tx, { companyId: 'c', jobId: 'j', previous: null, next: 'A-2' });
    expect(first.calls.map((call) => call.table)).toEqual(['salesQuery']);
    const same = fakeTx();
    await followJobLpoNumber(same.tx, { companyId: 'c', jobId: 'j', previous: 'A-2', next: 'A-2' });
    expect(same.calls).toEqual([]);
  });
});
