import { jobMaterialSummary } from '@/lib/jobs/jobMaterialSummary';
import { costsFor } from '@/lib/permissions/materialCost';

const resin = { materialId: 'r', material: { name: 'Resin', unit: 'kg' } };
const movements = [
  { ...resin, type: 'STOCK_OUT', quantity: 10, totalCost: 999, batchesUsed: [{ costAmount: 60 }, { costAmount: 48 }] },
  { ...resin, type: 'RETURN', quantity: 2, totalCost: 0, batchesUsed: [{ costAmount: 20 }] },
  { ...resin, type: 'STOCK_OUT', quantity: 1, totalCost: 12, batchesUsed: [] },
];

describe('job material summary', () => {
  it('takes the cost of returned material off the value', () => {
    expect(jobMaterialSummary(movements)).toEqual([{
      materialId: 'r', materialName: 'Resin', unit: 'kg',
      dispatched: 11, returned: 2, netConsumed: 9, availableToReturn: 9, netCost: 100,
    }]);
  });

  it('is sent without the value to a user who only views jobs and materials', () => {
    const rows = jobMaterialSummary(movements);
    const viewer = { isSuperAdmin: false, permissions: ['job.view', 'material.view'] };
    expect(costsFor(viewer, rows)[0]).toMatchObject({ dispatched: 11, netCost: null });
    expect(costsFor({ ...viewer, isSuperAdmin: true }, rows)[0].netCost).toBe(100);
  });
});
