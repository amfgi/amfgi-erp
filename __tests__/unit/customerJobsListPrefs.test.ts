import { customerJobsListPrefsKey, readCustomerJobsListPrefs, writeCustomerJobsListPrefs } from '@/lib/jobs/customerJobsListPrefs';

const store = new Map<string, string>();
const storage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
  removeItem: (key: string) => void store.delete(key),
};

beforeAll(() => {
  Object.assign(globalThis, { window: { localStorage: storage, sessionStorage: storage }, localStorage: storage, sessionStorage: storage });
});
afterAll(() => {
  for (const key of ['window', 'localStorage', 'sessionStorage']) delete (globalThis as Record<string, unknown>)[key];
});
beforeEach(() => store.clear());

describe('saved filters of the job list', () => {
  it('keeps the sort with the other filters', () => {
    const prefs = { searchQuery: 'tank', statusFilter: 'ACTIVE' as const, pageSize: 50, sort: 'CUSTOMER' as const };
    writeCustomerJobsListPrefs('co', prefs);
    expect(readCustomerJobsListPrefs('co')).toMatchObject({ searchQuery: 'tank', statusFilter: 'ACTIVE', sort: 'CUSTOMER' });
    expect(readCustomerJobsListPrefs('other')).toBeNull();
  });

  it('reads filters saved before the redesign, without the old scope', () => {
    store.set(customerJobsListPrefsKey('co'), JSON.stringify({ searchQuery: 'a', statusFilter: 'ON_HOLD', scopeFilter: 'VARIATION_ONLY' }));
    expect(readCustomerJobsListPrefs('co')).toEqual({ searchQuery: 'a', statusFilter: 'ON_HOLD' });
    store.set(customerJobsListPrefsKey('co'), JSON.stringify({ sort: 'OLD_SORT' }));
    expect(readCustomerJobsListPrefs('co')).toEqual({ sort: 'NEWEST' });
  });
});
