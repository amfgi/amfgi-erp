import {
  PayableError,
  assignSupplierPayable,
  leafFactsProblem,
  resolvePayableForPosting,
  supplierBalanceReportRows,
  supplierLedgerMode,
} from '@/lib/suppliers/supplierPayable';

type Account = {
  id: string;
  companyId: string;
  name: string;
  code: string | null;
  isActive: boolean;
  parentId: string | null;
  accountTypeId: string;
  supplierId: string | null;
  childCount: number;
  systemKey: string | null;
  accountType?: {
    increaseSide: 'DEBIT' | 'CREDIT';
    statementGroup: { normalSide: 'DEBIT' | 'CREDIT'; reportsOn: 'BALANCE_SHEET' | 'PROFIT_AND_LOSS' };
  };
};

type Supplier = {
  id: string;
  companyId: string;
  name: string;
  payableAccountId: string | null;
};

const controlType = {
  increaseSide: 'CREDIT' as const,
  statementGroup: { normalSide: 'CREDIT' as const, reportsOn: 'BALANCE_SHEET' as const },
};

function memory() {
  const accounts: Account[] = [];
  const suppliers: Supplier[] = [];
  let sequence = 0;

  function accountMatches(account: Account, where: Record<string, unknown>) {
    if (where.companyId && account.companyId !== where.companyId) return false;
    if (typeof where.id === 'string' && account.id !== where.id) return false;
    if (typeof where.supplierId === 'string' && account.supplierId !== where.supplierId) return false;
    if ('parentId' in where && account.parentId !== where.parentId) return false;
    if ('isActive' in where && account.isActive !== where.isActive) return false;
    if (typeof where.systemKey === 'string' && account.systemKey !== where.systemKey) return false;
    if (where.name && typeof where.name === 'object' && 'equals' in (where.name as object)) {
      const expected = String((where.name as { equals: string }).equals).toLowerCase();
      if (account.name.toLowerCase() !== expected) return false;
    }
    return true;
  }

  function present(account: Account) {
    return { ...account, _count: { children: account.childCount }, accountType: account.accountType };
  }

  const tx = {
    supplier: {
      async findFirst({ where, select }: { where: { id?: string; companyId?: string }; select?: { payableAccountId?: boolean } }) {
        const found = suppliers.find((supplier) => (
          (!where.id || supplier.id === where.id) && (!where.companyId || supplier.companyId === where.companyId)
        ));
        if (!found) return null;
        if (select && Object.keys(select).length === 1 && select.payableAccountId) {
          return { payableAccountId: found.payableAccountId };
        }
        return found;
      },
      async update({ where, data }: { where: { id: string }; data: Partial<Supplier> }) {
        const supplier = suppliers.find((row) => row.id === where.id);
        if (!supplier) throw new Error('missing supplier');
        Object.assign(supplier, data);
        return supplier;
      },
    },
    ledgerAccount: {
      async findFirst({ where }: { where: Record<string, unknown> }) {
        const found = accounts.find((account) => accountMatches(account, where));
        return found ? present(found) : null;
      },
      async create({ data }: { data: { id: string; companyId: string; accountTypeId: string; parentId: string; supplierId: string; name: string; isActive: boolean } }) {
        accounts.push({
          ...data,
          code: null,
          childCount: 0,
          systemKey: null,
          accountType: controlType,
        });
        return { id: data.id };
      },
    },
  };

  return {
    tx,
    suppliers,
    addSupplier(name: string, payableAccountId: string | null = null) {
      const supplier = { id: `s-${sequence += 1}`, companyId: 'co', name, payableAccountId };
      suppliers.push(supplier);
      return supplier;
    },
    addAccount(patch: Partial<Account> & { name: string }) {
      const account: Account = {
        id: patch.id ?? `a-${sequence += 1}`,
        companyId: 'co',
        name: patch.name,
        code: null,
        isActive: patch.isActive ?? true,
        parentId: patch.parentId ?? null,
        accountTypeId: patch.accountTypeId ?? 'ap-type',
        supplierId: patch.supplierId ?? null,
        childCount: patch.childCount ?? 0,
        systemKey: patch.systemKey ?? null,
        accountType: patch.accountType ?? controlType,
      };
      accounts.push(account);
      return account;
    },
  };
}

function withControl() {
  const db = memory();
  db.addAccount({
    id: 'ap',
    name: 'Accounts Payable',
    accountTypeId: 'ap-type',
    systemKey: 'accounts_payable',
  });
  return db;
}

describe('supplier payable choice', () => {
  it('treats an empty pointer with an owned ledger as the supplier’s own ledger', () => {
    expect(supplierLedgerMode({ payableAccountId: null, ownedLedgerId: null })).toBe('none');
    expect(supplierLedgerMode({ payableAccountId: null, ownedLedgerId: 'own' })).toBe('own');
    expect(supplierLedgerMode({ payableAccountId: 'own', ownedLedgerId: 'own' })).toBe('own');
    expect(supplierLedgerMode({ payableAccountId: 'shared', ownedLedgerId: 'own' })).toBe('existing');
  });

  it('rejects the control account, a parent, an inactive leaf, and another account type', () => {
    const control = { id: 'ap', isActive: true, parentId: 'ap', accountTypeId: 'ap-type', childCount: 0 };
    expect(leafFactsProblem(control, 'ap', 'ap-type')).toMatch(/cannot be the supplier ledger/);
    expect(leafFactsProblem({ id: 'parent', isActive: true, parentId: 'ap', accountTypeId: 'ap-type', childCount: 2 }, 'ap', 'ap-type')).toMatch(/cannot be the supplier ledger/);
    expect(leafFactsProblem({ id: 'old', isActive: false, parentId: 'ap', accountTypeId: 'ap-type', childCount: 0 }, 'ap', 'ap-type')).toMatch(/inactive/);
    expect(leafFactsProblem({ id: 'bank', isActive: true, parentId: 'ap', accountTypeId: 'bank', childCount: 0 }, 'ap', 'ap-type')).toMatch(/cannot be the supplier ledger/);
  });

  it('points a supplier at a shared payable leaf and credits that leaf', async () => {
    const db = withControl();
    const supplier = db.addSupplier('Beta');
    const shared = db.addAccount({ id: 'shared', name: 'Shared payable', parentId: 'ap' });
    await assignSupplierPayable(db.tx as never, 'co', supplier.id, { mode: 'existing', accountId: shared.id });
    const resolved = await resolvePayableForPosting(db.tx as never, 'co', supplier.id);
    expect(resolved).toEqual({ accountId: 'shared', supplierName: 'Beta' });
    expect(supplier.payableAccountId).toBe('shared');
  });

  it('keeps an existing owned ledger without rewriting the pointer', async () => {
    const db = withControl();
    const supplier = db.addSupplier('Acme');
    db.addAccount({ id: 'owned', name: 'Acme', parentId: 'ap', supplierId: supplier.id });
    const resolved = await resolvePayableForPosting(db.tx as never, 'co', supplier.id);
    expect(resolved.accountId).toBe('owned');
    expect(supplier.payableAccountId).toBeNull();
  });

  it('rejects Accounts Payable itself as the supplier ledger', async () => {
    const db = withControl();
    const supplier = db.addSupplier('Gamma');
    await expect(assignSupplierPayable(db.tx as never, 'co', supplier.id, { mode: 'existing', accountId: 'ap' })).rejects.toBeInstanceOf(PayableError);
  });
});

describe('supplier balance report rows', () => {
  it('keeps an owned ledger and adds an unowned shared leaf with every supplier who uses it', () => {
    const rows = supplierBalanceReportRows({
      owned: [{ id: 'owned', name: 'Acme', ownerName: 'Acme' }],
      extra: [{ id: 'shared', name: 'Shared payable', ownerName: null }],
      pointers: [
        { supplierName: 'Beta', payableAccountId: 'shared' },
        { supplierName: 'Gamma', payableAccountId: 'shared' },
      ],
      balanceByAccount: new Map([['shared', -5000]]),
    });
    expect(rows).toEqual([
      { accountId: 'owned', supplierName: 'Acme', balanceFils: 0 },
      { accountId: 'shared', supplierName: 'Shared payable — Beta, Gamma', balanceFils: -5000 },
    ]);
  });
});
