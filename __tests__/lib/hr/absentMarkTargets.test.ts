import {
  draftMatchesAbsentTarget,
  listAbsentMarkTargets,
  type AbsentMarkEmployee,
} from '@/lib/hr/absentMarkTargets';

function employees(rows: Array<AbsentMarkEmployee & { id: string }>) {
  return new Map(rows.map((row) => [row.id, row]));
}

const roster = employees([
  { id: 'worker-a', employeeType: 'LABOUR_WORKER', signatureGroup: 'Site A' },
  { id: 'worker-a-lower', employeeType: 'LABOUR_WORKER', signatureGroup: 'site a' },
  { id: 'worker-blank', employeeType: 'LABOUR_WORKER', signatureGroup: '  ' },
  { id: 'worker-missing-type', signatureGroup: 'Site A' },
  { id: 'driver', employeeType: 'DRIVER', signatureGroup: 'Site A' },
  { id: 'hybrid', employeeType: 'HYBRID_STAFF', signatureGroup: null },
  { id: 'office', employeeType: 'OFFICE_STAFF' },
  { id: 'on-leave', employeeType: 'LABOUR_WORKER', signatureGroup: 'Site A' },
]);

const drafts = [...roster.keys()].map((employeeId) => ({ employeeId }));
const onLeave = new Set(['on-leave']);

describe('listAbsentMarkTargets', () => {
  const targets = listAbsentMarkTargets(drafts, roster, onLeave);

  it('lists every occupied section and skips empty ones', () => {
    expect(targets.map((target) => target.label)).toEqual([
      'All employees',
      'Workers',
      'Workers · Site A',
      'Workers · site a',
      'Workers · No signature group',
      'Drivers',
      'Hybrid staff',
      'Office staff',
    ]);
  });

  it('counts workers by signature group and leaves on-leave people out', () => {
    const byLabel = Object.fromEntries(targets.map((target) => [target.label, target.count]));
    expect(byLabel['All employees']).toBe(7);
    expect(byLabel.Workers).toBe(4);
    expect(byLabel['Workers · Site A']).toBe(2);
    expect(byLabel['Workers · site a']).toBe(1);
    expect(byLabel['Workers · No signature group']).toBe(1);
    expect(byLabel.Drivers).toBe(1);
  });

  it('returns nothing when every row is on leave', () => {
    expect(listAbsentMarkTargets([{ employeeId: 'on-leave' }], roster, onLeave)).toEqual([]);
  });
});

describe('draftMatchesAbsentTarget', () => {
  it('keeps a signature group inside workers and out of other types', () => {
    const leave = onLeave;
    expect(draftMatchesAbsentTarget({ employeeId: 'worker-a' }, roster.get('worker-a'), 'group:Site A', leave)).toBe(true);
    expect(draftMatchesAbsentTarget({ employeeId: 'worker-a-lower' }, roster.get('worker-a-lower'), 'group:Site A', leave)).toBe(false);
    expect(draftMatchesAbsentTarget({ employeeId: 'driver' }, roster.get('driver'), 'group:Site A', leave)).toBe(false);
    expect(draftMatchesAbsentTarget({ employeeId: 'driver' }, roster.get('driver'), 'type:DRIVER', leave)).toBe(true);
    expect(draftMatchesAbsentTarget({ employeeId: 'worker-missing-type' }, roster.get('worker-missing-type'), 'type:LABOUR_WORKER', leave)).toBe(true);
    expect(draftMatchesAbsentTarget({ employeeId: 'office' }, roster.get('office'), 'type:LABOUR_WORKER', leave)).toBe(false);
  });

  it('does not mark someone who is on leave', () => {
    expect(draftMatchesAbsentTarget({ employeeId: 'on-leave' }, roster.get('on-leave'), 'all', onLeave)).toBe(false);
    expect(draftMatchesAbsentTarget({ employeeId: 'on-leave' }, roster.get('on-leave'), 'group:Site A', onLeave)).toBe(false);
  });
});
