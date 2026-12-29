import { ensureAccountingDefaults } from '@/lib/accounting/defaults';

jest.mock('@/lib/db/prisma', () => ({ prisma: {} }));
jest.mock('@/lib/accounting/foldPostingAccounts', () => ({
  applyPostingAccountFold: jest.fn(),
  postingParentsHaveDescendants: async () => false,
}));

type Row = Record<string, unknown> & { id: string };

function table(rows: Row[]) {
  const matches = (row: Row, where: Record<string, unknown> = {}) => Object.entries(where).every(([key, value]) => {
    if (value && typeof value === 'object' && 'in' in value) return (value.in as unknown[]).includes(row[key]);
    return row[key] === value;
  });
  return {
    findMany: async ({ where }: { where: Record<string, unknown> }) => rows.filter((row) => matches(row, where)),
    findFirst: async ({ where }: { where: Record<string, unknown> }) => rows.find((row) => matches(row, where)) ?? null,
    create: async ({ data }: { data: Row }) => { rows.push({ ...data }); return data; },
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const row = rows.find((item) => item.id === where.id);
      if (!row) throw new Error('Row not found');
      return Object.assign(row, data);
    },
  };
}

describe('chart for a new company', () => {
  it('has Petty Cash as a subaccount of BANK, and a second visit adds nothing', async () => {
    const company = { id: 'c1', accountingDefaultsVersion: 0 };
    const accounts: Row[] = [];
    const types: Row[] = [];
    const companies = table([company]);
    const db = {
      company: { ...companies, findUnique: companies.findFirst },
      ledgerStatementGroup: table([]),
      ledgerAccountType: table(types),
      ledgerAccount: table(accounts),
      material: table([]),
      $queryRaw: async () => [],
    } as unknown as Parameters<typeof ensureAccountingDefaults>[0];

    await ensureAccountingDefaults(db, 'c1');
    const bank = accounts.find((row) => row.systemKey === 'bank');
    const petty = accounts.filter((row) => row.systemKey === 'petty_cash');
    expect(bank?.name).toBe('BANK');
    expect(types.find((row) => row.id === bank?.accountTypeId)?.name).toBe('Bank');
    expect(petty).toHaveLength(1);
    expect(petty[0]).toMatchObject({ name: 'Petty Cash', parentId: bank?.id, accountTypeId: bank?.accountTypeId, isPettyCash: true });

    const count = accounts.length;
    await ensureAccountingDefaults(db, 'c1');
    expect(accounts).toHaveLength(count);
  });
});
