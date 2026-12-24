import {
  cashAccountProblem,
  chequeBankProblem,
  isPostingTypeKey,
  isProtectedAccountKey,
  planChartBackfill,
  planChartSeed,
  receivableControlProblem,
  salesPostingProblem,
  sharedPostingParentProblem,
  vatPostingProblem,
  isContraType,
  oppositeSide,
  parseMoney,
  type SeedAccountRow,
  type SeedGroupRow,
  type SeedTypeRow,
} from '@/lib/accounting/rules';
import { prepareJournalLines } from '@/lib/accounting/posting';

describe('accounting rules', () => {
  it('keeps money out as the opposite side', () => {
    expect(oppositeSide('DEBIT')).toBe('CREDIT');
    expect(oppositeSide('CREDIT')).toBe('DEBIT');
  });

  it('marks a mismatched increase side as contra', () => {
    expect(isContraType('CREDIT', 'DEBIT')).toBe(true);
    expect(isContraType('DEBIT', 'CREDIT')).toBe(true);
    expect(isContraType('CREDIT', 'CREDIT')).toBe(false);
  });

  it('rejects negative and extra decimal amounts', () => {
    expect(parseMoney('-1').ok).toBe(false);
    expect(parseMoney('10.005').ok).toBe(false);
    expect(parseMoney('10.5')).toEqual({ ok: true, fils: 1050 });
    expect(parseMoney('')).toEqual({ ok: true, fils: 0 });
  });

  it('requires a balanced journal with one side per line', () => {
    const bad = prepareJournalLines([
      { accountId: 'a', debit: '10', credit: '10' },
      { accountId: 'b', debit: '0', credit: '0' },
    ]);
    expect(bad.ok).toBe(false);

    const good = prepareJournalLines([
      { accountId: 'ar', debit: '10500', credit: '' },
      { accountId: 'sales', debit: '', credit: '10000' },
      { accountId: 'vat', debit: '', credit: '500' },
      { accountId: '', debit: '', credit: '' },
    ]);
    expect(good.ok).toBe(true);
    if (good.ok) {
      expect(good.lines).toHaveLength(3);
      expect(good.debitFils).toBe(good.creditFils);
    }
  });
});

function group(id: string, name: string, systemKey: string | null = null): SeedGroupRow {
  return { id, name, systemKey };
}

function type(id: string, name: string, statementGroupId: string, systemKey: string | null = null): SeedTypeRow {
  return { id, name, statementGroupId, systemKey };
}

function account(patch: Partial<SeedAccountRow> & Pick<SeedAccountRow, 'id' | 'name' | 'accountTypeId'>): SeedAccountRow {
  return {
    systemKey: null,
    parentId: null,
    customerId: null,
    supplierId: null,
    isActive: true,
    ...patch,
  };
}

describe('default chart matcher', () => {
  it('keeps a renamed Asset group when the Bank type name is unchanged', () => {
    const actions = planChartSeed({
      groups: [group('g-asset', 'Resources')],
      types: [type('t-bank', 'Bank', 'g-asset')],
      accounts: [],
      scope: 'all',
    });
    expect(actions).toContainEqual({ kind: 'attach-group', id: 'g-asset', systemKey: 'asset' });
    expect(actions.some((action) => action.kind === 'insert-group' && action.name === 'Asset')).toBe(false);
  });

  it('puts the Income type key on the type that still holds Sales', () => {
    const actions = planChartSeed({
      groups: [group('g-income', 'Income')],
      types: [type('t-income', 'Revenue', 'g-income')],
      accounts: [account({ id: 'sales', name: 'Sales', accountTypeId: 't-income' })],
      scope: 'all',
    });
    expect(actions).toContainEqual({ kind: 'attach-type', id: 't-income', systemKey: 'income' });
    expect(actions.some((action) => action.kind === 'insert-type' && action.name === 'Income')).toBe(false);
  });

  it('inserts Sales when the account itself was renamed', () => {
    const actions = planChartSeed({
      groups: [group('g-income', 'Income')],
      types: [type('t-income', 'Income', 'g-income')],
      accounts: [account({ id: 'renamed', name: 'Product sales', accountTypeId: 't-income' })],
      scope: 'all',
    });
    expect(actions).toContainEqual({ kind: 'insert-account', systemKey: 'sales', name: 'Sales of Product Income', typeKey: 'income' });
    expect(actions.some((action) => action.kind === 'attach-account' && action.id === 'renamed')).toBe(false);
  });

  it('puts Bank on the ordinary root when a party ledger has the same name', () => {
    const actions = planChartSeed({
      groups: [group('g-asset', 'Asset')],
      types: [type('t-bank', 'Bank', 'g-asset')],
      accounts: [
        account({ id: 'party', name: 'Bank', accountTypeId: 't-bank', supplierId: 'supplier-1' }),
        account({ id: 'root', name: 'Bank', accountTypeId: 't-bank' }),
      ],
      scope: 'all',
    });
    expect(actions).toContainEqual({ kind: 'attach-account', id: 'root', systemKey: 'bank' });
    expect(actions.some((action) => action.kind === 'attach-account' && action.id === 'party')).toBe(false);
  });

  it('skips Bank when only a party root has that name, and still inserts beside a child', () => {
    const blocked = planChartSeed({
      groups: [group('g-asset', 'Asset')],
      types: [type('t-bank', 'Bank', 'g-asset')],
      accounts: [account({ id: 'party', name: 'Bank', accountTypeId: 't-bank', customerId: 'customer-1' })],
      scope: 'all',
    });
    expect(blocked.some((action) => action.kind === 'attach-account' && action.systemKey === 'bank')).toBe(false);
    expect(blocked.some((action) => action.kind === 'insert-account' && action.systemKey === 'bank')).toBe(false);

    const child = planChartSeed({
      groups: [group('g-asset', 'Asset')],
      types: [type('t-bank', 'Bank', 'g-asset')],
      accounts: [account({ id: 'child', name: 'Bank', accountTypeId: 't-bank', parentId: 'parent' })],
      scope: 'all',
    });
    expect(child).toContainEqual({ kind: 'insert-account', systemKey: 'bank', name: 'BANK', typeKey: 'bank' });
  });

  it('starts a new company with BANK of type Bank and Petty Cash under it', () => {
    const actions = planChartSeed({ groups: [], types: [], accounts: [], scope: 'all' });
    const bank = actions.findIndex((action) => action.kind === 'insert-account' && action.systemKey === 'bank');
    const petty = actions.findIndex((action) => action.kind === 'insert-petty-cash');
    expect(actions).toContainEqual(expect.objectContaining({ kind: 'insert-type', systemKey: 'bank', name: 'Bank' }));
    expect(actions[bank]).toMatchObject({ name: 'BANK', typeKey: 'bank' });
    expect(actions[petty]).toMatchObject({ name: 'Petty Cash', typeKey: 'bank', parentKey: 'bank' });
    expect(petty).toBeGreaterThan(bank);
  });

  it('does not add Petty cash to a chart that already has accounts', () => {
    const accounts = [account({ id: 'root', name: 'Cash and cash equivalents', accountTypeId: 't-bank' })];
    const input = { groups: [group('g-asset', 'Asset')], types: [type('t-bank', 'Bank', 'g-asset')], accounts };
    const actions = planChartSeed({ ...input, scope: 'all' });
    expect(actions).toContainEqual({ kind: 'attach-account', id: 'root', systemKey: 'bank' });
    expect(actions.some((action) => action.kind === 'insert-petty-cash')).toBe(false);
    expect(planChartSeed({ ...input, accounts: [], scope: 'protected' }).some((action) => action.kind === 'insert-petty-cash')).toBe(false);
  });

  it('does not reuse a row that already has a different key', () => {
    const actions = planChartSeed({
      groups: [group('g-asset', 'Asset', 'liability')],
      types: [],
      accounts: [],
      scope: 'all',
    });
    expect(actions.some((action) => action.kind === 'attach-group' && action.id === 'g-asset' && action.systemKey === 'asset')).toBe(false);
    expect(actions.some((action) => action.kind === 'insert-group' && action.systemKey === 'asset')).toBe(false);
  });

  it('attaches an inactive Sales root instead of inserting another', () => {
    const actions = planChartSeed({
      groups: [group('g-income', 'Income')],
      types: [type('t-income', 'Income', 'g-income')],
      accounts: [account({ id: 'sales', name: 'Sales', accountTypeId: 't-income', isActive: false })],
      scope: 'all',
    });
    expect(actions).toContainEqual({ kind: 'attach-account', id: 'sales', systemKey: 'sales' });
    expect(actions.some((action) => action.kind === 'insert-account' && action.systemKey === 'sales')).toBe(false);
  });

  it('does not bring Salaries back after the first visit, and does restore a missing Bank', () => {
    const salaries = planChartSeed({ groups: [], types: [], accounts: [], scope: 'protected' });
    expect(salaries.some((action) => action.kind === 'insert-account' && action.systemKey === 'salaries')).toBe(false);

    const bank = planChartSeed({
      groups: [group('g-asset', 'Asset', 'asset')],
      types: [type('t-bank', 'Bank', 'g-asset', 'bank')],
      accounts: [],
      scope: 'protected',
    });
    expect(bank).toContainEqual({ kind: 'insert-account', systemKey: 'bank', name: 'BANK', typeKey: 'bank' });
  });

  it('restores Cost of sales on the protected pass and still skips Salaries', () => {
    const actions = planChartSeed({ groups: [], types: [], accounts: [], scope: 'protected' });
    expect(actions).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'insert-group', systemKey: 'cost_of_goods_sold', name: 'Cost of sales' }),
      expect.objectContaining({ kind: 'insert-type', systemKey: 'cost_of_goods_sold', name: 'Cost of sales' }),
      expect.objectContaining({ kind: 'insert-type', systemKey: 'current_assets', name: 'Current assets' }),
      expect.objectContaining({ kind: 'insert-account', systemKey: 'cost_of_goods_sold', name: 'Cost of sales' }),
    ]));
    expect(actions.some((action) => action.kind === 'insert-account' && action.systemKey === 'salaries')).toBe(false);
    expect(actions.some((action) => action.kind === 'insert-type' && action.systemKey === 'other_current_asset')).toBe(false);
  });

  it('attaches the old VAT and Inventory rows even when their type labels are old', () => {
    const actions = planChartSeed({
      groups: [group('g-asset', 'Asset', 'asset'), group('g-liability', 'Liability', 'liability')],
      types: [
        type('t-oca', 'Other Current Asset', 'g-asset'),
        type('t-ocl', 'Other Current Liability', 'g-liability'),
      ],
      accounts: [
        account({ id: 'vat', name: 'VAT', accountTypeId: 't-ocl' }),
        account({ id: 'inventory', name: 'Inventory', accountTypeId: 't-oca' }),
      ],
      scope: 'all',
    });
    expect(actions).toContainEqual({ kind: 'attach-type', id: 't-ocl', systemKey: 'other_current_liability' });
    expect(actions).toContainEqual({ kind: 'attach-account', id: 'vat', systemKey: 'vat' });
    expect(actions).toContainEqual({ kind: 'attach-account', id: 'inventory', systemKey: 'inventory' });
    expect(actions.some((action) => action.kind === 'attach-type' && action.id === 't-oca' && action.systemKey === 'current_assets')).toBe(false);
  });
});

const creditIncome = {
  isActive: true,
  isRoot: true,
  increaseSide: 'CREDIT' as const,
  reportsOn: 'PROFIT_AND_LOSS' as const,
  normalSide: 'CREDIT' as const,
};

const cashFacts = {
  isActive: true,
  childCount: 0,
  typeKey: 'other_current_asset',
  accountKey: 'petty_cash',
  reportsOn: 'BALANCE_SHEET' as const,
  normalSide: 'DEBIT' as const,
  increaseSide: 'DEBIT' as const,
  pettyCash: true,
};

describe('posting side checks', () => {
  it('accepts Sales after the group is renamed when the sides stay right', () => {
    expect(salesPostingProblem(creditIncome)).toBeNull();
    expect(salesPostingProblem({ ...creditIncome, increaseSide: 'DEBIT' })).toMatch(/increase on credit/);
  });

  it('rejects a subaccount under Sales of Product Income and Cost of sales', () => {
    expect(sharedPostingParentProblem({ name: 'Sales of Product Income', systemKey: 'sales' })).toMatch(/total/);
    expect(sharedPostingParentProblem({ name: 'Cost of sales', systemKey: 'cost_of_goods_sold' })).toMatch(/total/);
    expect(sharedPostingParentProblem({ name: 'Accounts Receivable', systemKey: 'accounts_receivable' })).toBeNull();
    expect(sharedPostingParentProblem(null)).toBeNull();
  });

  it('reports an inactive VAT account as inactive', () => {
    expect(vatPostingProblem(true, {
      isActive: false,
      isRoot: true,
      increaseSide: 'CREDIT',
      reportsOn: 'BALANCE_SHEET',
      normalSide: 'CREDIT',
    })).toMatch(/inactive/);
  });

  it('does not attach Cheques receivable when that root name is already used', () => {
    const actions = planChartSeed({
      groups: [group('g-asset', 'Asset', 'asset')],
      types: [type('t-asset', 'Other Current Asset', 'g-asset', 'other_current_asset')],
      accounts: [account({ id: 'taken', name: 'Cheques receivable', accountTypeId: 't-asset' })],
      scope: 'protected',
    });
    expect(actions.some((action) => action.kind === 'attach-account' && action.systemKey === 'cheques_receivable')).toBe(false);
    expect(actions.some((action) => action.kind === 'insert-account' && action.systemKey === 'cheques_receivable')).toBe(false);
  });

  it('rejects cash taken from Inventory and from a petty cash account outside the bank type', () => {
    expect(cashAccountProblem({ ...cashFacts, accountKey: 'inventory' }, 'Inventory')).toMatch(/cannot be the account/);
    expect(cashAccountProblem({ ...cashFacts, accountKey: 'cheques_receivable' }, 'Cheques receivable')).toMatch(/cannot be the account/);
    expect(cashAccountProblem(cashFacts, 'Petty cash')).toMatch(/Choose petty cash/);
    expect(cashAccountProblem({ ...cashFacts, typeKey: 'bank', accountKey: null }, 'Petty Cash')).toBeNull();
    expect(chequeBankProblem(cashFacts, 'Petty cash')).toMatch(/bank account/);
    expect(chequeBankProblem({ ...cashFacts, typeKey: 'bank', accountKey: 'bank', pettyCash: false }, 'Bank')).toBeNull();
  });

  it('keeps bank accounts out of Cash and petty cash out of Deposit and Cheque', () => {
    const child = { ...cashFacts, typeKey: 'bank', accountKey: null };
    expect(cashAccountProblem({ ...child, pettyCash: false }, 'RAK Bank')).toMatch(/Choose petty cash/);
    expect(chequeBankProblem(child, 'Petty Cash')).toMatch(/is petty cash/);
  });

  it('renames the mapped rows and moves Inventory onto Current assets', () => {
    const actions = planChartBackfill({
      groups: [group('g-cogs', 'Cost of Goods Sold', 'cost_of_goods_sold')],
      types: [
        type('t-bank', 'Cash and cash equivalents', 'g-asset', 'bank'),
        type('t-oca', 'Other Current Asset', 'g-asset', 'other_current_asset'),
        type('t-current', 'Current assets', 'g-asset', 'current_assets'),
      ],
      accounts: [
        account({ id: 'bank', name: 'Cash and cash equivalents', accountTypeId: 't-bank', systemKey: 'bank' }),
        account({ id: 'inventory', name: 'Inventory', accountTypeId: 't-oca', systemKey: 'inventory' }),
        account({ id: 'petty', name: 'Petty cash', accountTypeId: 't-oca', systemKey: 'petty_cash' }),
      ],
    });
    expect(actions).toContainEqual({ kind: 'rename-group', id: 'g-cogs', name: 'Cost of sales' });
    expect(actions).toContainEqual({ kind: 'rename-type', id: 't-bank', name: 'Bank' });
    expect(actions).toContainEqual({ kind: 'rename-account', id: 'bank', name: 'BANK' });
    expect(actions).toContainEqual({ kind: 'move-account-type', id: 'inventory', accountTypeId: 't-current' });
    expect(actions.some((action) => action.kind === 'rename-type' && action.id === 't-oca')).toBe(false);
    expect(actions.some((action) => action.kind === 'move-account-type' && action.id === 'petty')).toBe(false);
  });

  it('leaves a system row alone when another row already uses the new name', () => {
    const actions = planChartBackfill({
      groups: [],
      types: [
        type('t-bank', 'Cash and cash equivalents', 'g-asset', 'bank'),
        type('t-cash', 'Bank', 'g-asset'),
      ],
      accounts: [
        account({ id: 'bank', name: 'Cash and cash equivalents', accountTypeId: 't-bank', systemKey: 'bank' }),
        account({ id: 'cash', name: 'Bank', accountTypeId: 't-cash' }),
      ],
    });
    expect(actions.some((action) => action.kind === 'rename-type' && action.id === 't-bank')).toBe(false);
    expect(actions.some((action) => action.kind === 'rename-account' && action.id === 'bank')).toBe(false);
  });

  it('requires the receivable control to stay an active debit root', () => {
    expect(receivableControlProblem({
      isActive: true,
      isRoot: true,
      increaseSide: 'DEBIT',
      reportsOn: 'BALANCE_SHEET',
      normalSide: 'DEBIT',
    })).toBeNull();
    expect(isProtectedAccountKey('sales')).toBe(true);
    expect(isProtectedAccountKey('salaries')).toBe(false);
    expect(isPostingTypeKey('bank')).toBe(true);
    expect(isPostingTypeKey('credit_card')).toBe(false);
  });
});
