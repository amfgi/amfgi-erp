import { groupJobFamilies, jobFamilyWhere, loadMatchingFamilyJobIds } from '@/lib/jobs/jobFamilies';

const parent = (id: string) => ({ id, jobNumber: `JOB-${id}`, parentJobId: null });
const variation = (id: string, parentJobId: string, suffix: string) => ({
  id,
  jobNumber: `JOB-${parentJobId}-${suffix}`,
  parentJobId,
});

describe('job families', () => {
  it('finds a parent by its own fields or by one of its variations', () => {
    const filter = { companyId: 'co', status: 'ACTIVE' as const };
    expect(jobFamilyWhere('co', filter)).toEqual({
      companyId: 'co',
      parentJobId: null,
      OR: [filter, { variations: { some: filter } }],
    });
  });

  it('puts variations on their parent in number order', () => {
    const [first, second] = groupJobFamilies(
      [parent('1'), parent('2')],
      [variation('c', '1', '10'), variation('a', '1', '2')],
      new Set(['1', 'a', 'c', '2']),
    );
    expect(first.variations.map((job) => job.jobNumber)).toEqual(['JOB-1-2', 'JOB-1-10']);
    expect(first.variations[0].parentJobNumber).toBe('JOB-1');
    expect(first.variationCount).toBe(2);
    expect(second.variations).toEqual([]);
    expect(second.variationCount).toBe(0);
  });

  it('marks a parent that is listed only because of a variation', () => {
    const [family] = groupJobFamilies(
      [parent('1')],
      [variation('a', '1', '1'), variation('b', '1', '2')],
      new Set(['b']),
    );
    expect(family.matchesFilter).toBe(false);
    expect(family.variations.map((job) => job.matchesFilter)).toEqual([false, true]);
  });

  it('does not query without parents', async () => {
    const findMany = jest.fn();
    await expect(loadMatchingFamilyJobIds({ job: { findMany } } as never, {}, [])).resolves.toEqual(new Set());
    expect(findMany).not.toHaveBeenCalled();
  });
});
