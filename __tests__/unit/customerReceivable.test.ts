import {
  ReceivableError,
  assignCustomerReceivable,
  controlFactsProblem,
  convertChoiceProblem,
  customerLedgerMode,
  leafFactsProblem,
  postingDecision,
  resolveReceivableForPosting,
} from '@/lib/customers/customerReceivable';

type Account = {
  id: string;
  companyId: string;
  name: string;
  code: string | null;
  isActive: boolean;
  parentId: string | null;
  accountTypeId: string;
  customerId: string | null;
  childCount: number;
  systemKey: string | null;
  accountType?: {
    name: string;
    increaseSide: 'DEBIT' | 'CREDIT';
    statementGroup: { name: string; normalSide: 'DEBIT' | 'CREDIT'; reportsOn: 'BALANCE_SHEET' | 'PROFIT_AND_LOSS' };
  };
};

type Customer = {
  id: string;
  companyId: string;
  name: string;
  receivableAccountId: string | null;
};

const controlType = {
  name: 'Accounts Receivable',
  increaseSide: 'DEBIT' as const,
  statementGroup: { name: 'Asset', normalSide: 'DEBIT' as const, reportsOn: 'BALANCE_SHEET' as const },
};

function memory() {
  const accounts: Account[] = [];
  const customers: Customer[] = [];
  let sequence = 0;

  function nameMatches(filter: { equals?: string } | undefined, name: string) {
    if (!filter?.equals) return true;
    return name.toLowerCase() === filter.equals.toLowerCase();
  }

  function accountMatches(account: Account, where: Record<string, unknown>) {
    if (where.companyId && account.companyId !== where.companyId) return false;
    if (typeof where.id === 'string' && account.id !== where.id) return false;
    if (where.id && typeof where.id === 'object' && 'in' in (where.id as object)) {
      if (!(where.id as { in: string[] }).in.includes(account.id)) return false;
    }
    if (typeof where.customerId === 'string' && account.customerId !== where.customerId) return false;
    if (where.customerId && typeof where.customerId === 'object' && 'in' in (where.customerId as object)) {
      if (!account.customerId || !(where.customerId as { in: string[] }).in.includes(account.customerId)) return false;
    }
    if ('parentId' in where && account.parentId !== where.parentId) return false;
    if ('isActive' in where && account.isActive !== where.isActive) return false;
    if (typeof where.systemKey === 'string' && account.systemKey !== where.systemKey) return false;
    if (where.name && !nameMatches(where.name as { equals?: string }, account.name)) return false;
    return true;
  }

  function present(account: Account, select: Record<string, unknown> | undefined) {
    const full = {
      ...account,
      _count: { children: account.childCount },
      accountType: account.accountType,
    };
    if (!select) return full;
    if (select._count || select.accountType) return full;
    const picked: Record<string, unknown> = {};
    for (const key of Object.keys(select)) picked[key] = full[key as keyof typeof full];
    return picked;
  }

  const tx = {
    customer: {
      async findFirst({ where }: { where: { id: string } }) {
        return customers.find((customer) => customer.id === where.id) ?? null;
      },
      async update({ where, data }: { where: { id: string }; data: Partial<Customer> }) {
        const customer = customers.find((row) => row.id === where.id);
        if (!customer) throw new Error('missing customer');
        Object.assign(customer, data);
        return customer;
      },
    },
    ledgerAccount: {
      async findFirst({ where, select }: { where: Record<string, unknown>; select?: Record<string, unknown> }) {
        const found = accounts.find((account) => accountMatches(account, where));
        return found ? present(found, select) : null;
      },
      async findMany({ where, select }: { where: Record<string, unknown>; select?: Record<string, unknown> }) {
        return accounts.filter((account) => accountMatches(account, where)).map((account) => present(account, select));
      },
      async create({ data }: { data: { id: string; companyId: string; accountTypeId: string; parentId: string; customerId: string; name: string; isActive: boolean } }) {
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
    accounts,
    customers,
    addCustomer(name: string, receivableAccountId: string | null = null) {
      const customer = { id: `c-${sequence += 1}`, companyId: 'co', name, receivableAccountId };
      customers.push(customer);
      return customer;
    },
    addAccount(patch: Partial<Account> & { name: string }) {
      const account: Account = {
        id: patch.id ?? `a-${sequence += 1}`,
        companyId: 'co',
        name: patch.name,
        code: patch.code ?? null,
        isActive: patch.isActive ?? true,
        parentId: patch.parentId ?? null,
        accountTypeId: patch.accountTypeId ?? 'ar-type',
        customerId: patch.customerId ?? null,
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
  const control = db.addAccount({
    id: 'ar',
    name: 'Accounts Receivable',
    accountTypeId: 'ar-type',
    systemKey: 'accounts_receivable',
  });
  return { db, control };
}

describe('customer receivable decisions', () => {
  it('rejects a missing or mistyped control and a non-leaf', () => {
    expect(controlFactsProblem(null)).toMatch(/missing/);
    expect(controlFactsProblem({
      isActive: true,
      isRoot: true,
      increaseSide: 'CREDIT',
      reportsOn: 'BALANCE_SHEET',
      normalSide: 'DEBIT',
    })).toMatch(/debit on the balance sheet/);
    expect(controlFactsProblem({
      isActive: true,
      isRoot: true,
      increaseSide: 'DEBIT',
      reportsOn: 'BALANCE_SHEET',
      normalSide: 'DEBIT',
    })).toBeNull();
    expect(leafFactsProblem(null, 'ar', 'ar-type')).toMatch(/cannot be the customer ledger/);
    expect(leafFactsProblem({ id: 'ar', isActive: true, parentId: null, accountTypeId: 'ar-type', childCount: 0 }, 'ar', 'ar-type')).toMatch(/cannot be the customer ledger/);
    expect(leafFactsProblem({ id: 'parent', isActive: true, parentId: 'ar', accountTypeId: 'ar-type', childCount: 2 }, 'ar', 'ar-type')).toMatch(/cannot be the customer ledger/);
    expect(leafFactsProblem({ id: 'bank', isActive: true, parentId: 'ar', accountTypeId: 'bank-type', childCount: 0 }, 'ar', 'ar-type')).toMatch(/cannot be the customer ledger/);
    expect(leafFactsProblem({ id: 'old', isActive: false, parentId: 'ar', accountTypeId: 'ar-type', childCount: 0 }, 'ar', 'ar-type')).toMatch(/inactive/);
  });

  it('tells own, existing, and none apart, and does not replace an inactive link', () => {
    expect(customerLedgerMode({ receivableAccountId: null, ownedLedgerId: null })).toBe('none');
    expect(customerLedgerMode({ receivableAccountId: null, ownedLedgerId: 'own' })).toBe('own');
    expect(customerLedgerMode({ receivableAccountId: 'own', ownedLedgerId: 'own' })).toBe('own');
    expect(customerLedgerMode({ receivableAccountId: 'shared', ownedLedgerId: 'own' })).toBe('existing');
    expect(postingDecision(null, null)).toEqual({ kind: 'create' });
    expect(postingDecision(null, { id: 'own', usable: true })).toEqual({ kind: 'use', accountId: 'own', fillPointer: true });
    expect(postingDecision({ id: 'shared', usable: true }, null)).toEqual({ kind: 'use', accountId: 'shared', fillPointer: false });
    expect(postingDecision({ id: 'old', usable: false }, { id: 'own', usable: true })).toEqual({ kind: 'error' });
    expect(postingDecision(null, { id: 'own', usable: false })).toEqual({ kind: 'error' });
    expect(convertChoiceProblem('customer', 'leaf')).toBeNull();
    expect(convertChoiceProblem('other', 'leaf')).toMatch(/Change the customer ledger/);
  });
});

describe('assignCustomerReceivable', () => {
  it('creates one named leaf and reuses it', async () => {
    const { db, control } = withControl();
    const customer = db.addCustomer('Acme');
    await assignCustomerReceivable(db.tx as never, 'co', customer.id, { mode: 'own' });
    await assignCustomerReceivable(db.tx as never, 'co', customer.id, { mode: 'own' });
    const leaves = db.accounts.filter((account) => account.parentId === control.id);
    expect(leaves).toHaveLength(1);
    expect(leaves[0]).toMatchObject({ name: 'Acme', customerId: customer.id, accountTypeId: 'ar-type' });
    expect(customer.receivableAccountId).toBe(leaves[0].id);
  });

  it('rejects a blank existing choice and does not insert a leaf', async () => {
    const { db } = withControl();
    const customer = db.addCustomer('Acme');
    await expect(assignCustomerReceivable(db.tx as never, 'co', customer.id, { mode: 'existing', accountId: ' ' })).rejects.toBeInstanceOf(ReceivableError);
    expect(db.accounts.filter((account) => account.parentId)).toHaveLength(0);
    expect(customer.receivableAccountId).toBeNull();
  });

  it('points at an existing leaf without creating one or changing its owner', async () => {
    const { db, control } = withControl();
    const owner = db.addCustomer('Owner');
    const shared = db.addAccount({ name: 'Group receivable', parentId: control.id, customerId: owner.id });
    const customer = db.addCustomer('Site');
    await assignCustomerReceivable(db.tx as never, 'co', customer.id, { mode: 'existing', accountId: shared.id });
    expect(customer.receivableAccountId).toBe(shared.id);
    expect(shared.customerId).toBe(owner.id);
    expect(db.accounts.filter((account) => account.parentId === control.id)).toHaveLength(1);
  });

  it('rolls a name clash back to the caller without inserting', async () => {
    const { db, control } = withControl();
    db.addAccount({ name: 'Acme', parentId: control.id, customerId: null });
    const customer = db.addCustomer('Acme');
    await expect(assignCustomerReceivable(db.tx as never, 'co', customer.id, { mode: 'own' })).rejects.toThrow(/already exists/);
    expect(customer.receivableAccountId).toBeNull();
    expect(db.accounts.filter((account) => account.parentId === control.id)).toHaveLength(1);
  });

  it('rejects the control account, a parent, and a non-receivable type', async () => {
    const { db, control } = withControl();
    const customer = db.addCustomer('Acme');
    const parent = db.addAccount({ name: 'Parent', parentId: control.id, childCount: 1 });
    const bank = db.addAccount({ name: 'Bank child', parentId: control.id, accountTypeId: 'bank' });
    await expect(assignCustomerReceivable(db.tx as never, 'co', customer.id, { mode: 'existing', accountId: control.id })).rejects.toThrow(/cannot be the customer ledger/);
    await expect(assignCustomerReceivable(db.tx as never, 'co', customer.id, { mode: 'existing', accountId: parent.id })).rejects.toThrow(/cannot be the customer ledger/);
    await expect(assignCustomerReceivable(db.tx as never, 'co', customer.id, { mode: 'existing', accountId: bank.id })).rejects.toThrow(/cannot be the customer ledger/);
    expect(customer.receivableAccountId).toBeNull();
  });

  it('keeps an inactive link and moves only when a different active leaf is chosen', async () => {
    const { db, control } = withControl();
    const customer = db.addCustomer('Acme', 'old');
    db.addAccount({ id: 'old', name: 'Old', parentId: control.id, customerId: customer.id, isActive: false });
    const active = db.addAccount({ name: 'Active', parentId: control.id });
    await assignCustomerReceivable(db.tx as never, 'co', customer.id, { mode: 'existing', accountId: 'old' });
    expect(customer.receivableAccountId).toBe('old');
    await assignCustomerReceivable(db.tx as never, 'co', customer.id, { mode: 'existing', accountId: active.id });
    expect(customer.receivableAccountId).toBe(active.id);
    expect(db.accounts.find((account) => account.id === 'old')?.customerId).toBe(customer.id);
  });

  it('creates a leaf for a customer who was sharing, and does not delete the shared leaf', async () => {
    const { db, control } = withControl();
    const shared = db.addAccount({ name: 'Group', parentId: control.id, customerId: 'owner' });
    const customer = db.addCustomer('Site', shared.id);
    await assignCustomerReceivable(db.tx as never, 'co', customer.id, { mode: 'own' });
    expect(customer.receivableAccountId).not.toBe(shared.id);
    expect(db.accounts.find((account) => account.id === shared.id)).toBeTruthy();
    expect(db.accounts.find((account) => account.customerId === customer.id)?.name).toBe('Site');
  });

  it('does not rename an existing own leaf when the customer name changes', async () => {
    const { db, control } = withControl();
    const customer = db.addCustomer('New name');
    const own = db.addAccount({ name: 'Old name', parentId: control.id, customerId: customer.id });
    await assignCustomerReceivable(db.tx as never, 'co', customer.id, { mode: 'own' });
    expect(own.name).toBe('Old name');
    expect(customer.receivableAccountId).toBe(own.id);
    expect(db.accounts.filter((account) => account.parentId === control.id)).toHaveLength(1);
  });
});

describe('resolveReceivableForPosting', () => {
  it('creates, links, and returns one leaf when nothing is linked', async () => {
    const { db } = withControl();
    const customer = db.addCustomer('Acme');
    const id = await resolveReceivableForPosting(db.tx as never, 'co', customer.id);
    expect(customer.receivableAccountId).toBe(id);
    expect(db.accounts.filter((account) => account.customerId === customer.id)).toHaveLength(1);
  });

  it('fills the pointer from the legacy own leaf and does not create another', async () => {
    const { db, control } = withControl();
    const customer = db.addCustomer('Acme');
    const own = db.addAccount({ name: 'Acme', parentId: control.id, customerId: customer.id });
    const id = await resolveReceivableForPosting(db.tx as never, 'co', customer.id);
    expect(id).toBe(own.id);
    expect(customer.receivableAccountId).toBe(own.id);
    expect(db.accounts.filter((account) => account.parentId === control.id)).toHaveLength(1);
  });

  it('does not replace an inactive linked leaf', async () => {
    const { db, control } = withControl();
    const customer = db.addCustomer('Acme', 'old');
    db.addAccount({ id: 'old', name: 'Old', parentId: control.id, customerId: customer.id, isActive: false });
    await expect(resolveReceivableForPosting(db.tx as never, 'co', customer.id)).rejects.toThrow(/cannot take an invoice/);
    expect(db.accounts.filter((account) => account.parentId === control.id)).toHaveLength(1);
  });

  it('posts a shared customer to the shared leaf', async () => {
    const { db, control } = withControl();
    const shared = db.addAccount({ name: 'Group', parentId: control.id, customerId: 'owner' });
    const customer = db.addCustomer('Site', shared.id);
    const id = await resolveReceivableForPosting(db.tx as never, 'co', customer.id);
    expect(id).toBe(shared.id);
    expect(db.accounts.filter((account) => account.customerId === customer.id)).toHaveLength(0);
  });

  it('rejects a different account id after resolving, without a second leaf', async () => {
    const { db, control } = withControl();
    const shared = db.addAccount({ name: 'Group', parentId: control.id });
    const customer = db.addCustomer('Site', shared.id);
    const resolved = await resolveReceivableForPosting(db.tx as never, 'co', customer.id);
    expect(convertChoiceProblem('other-leaf', resolved)).toMatch(/Change the customer ledger/);
    expect(convertChoiceProblem('customer', resolved)).toBeNull();
    expect(db.accounts.filter((account) => account.customerId === customer.id)).toHaveLength(0);
  });
});
