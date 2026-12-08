import {
  cashAccountProblem,
  chequeBankProblem,
  isPostingTypeKey,
  isProtectedAccountKey,
  planChartSeed,
  receivableControlProblem,
  salesPostingProblem,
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
    expect(actions).toContainEqual({ kind: 'insert-account', systemKey: 'sales', name: 'Sales', typeKey: 'income' });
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
    expect(child).toContainEqual({ kind: 'insert-account', systemKey: 'bank', name: 'Bank', typeKey: 'bank' });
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
    expect(bank).toContainEqual({ kind: 'insert-account', systemKey: 'bank', name: 'Bank', typeKey: 'bank' });
  });

  it('restores Cost of Goods Sold on the protected pass and still skips Salaries', () => {
    const actions = planChartSeed({ groups: [], types: [], accounts: [], scope: 'protected' });
    expect(actions).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'insert-group', systemKey: 'cost_of_goods_sold', name: 'Cost of Goods Sold' }),
      expect.objectContaining({ kind: 'insert-type', systemKey: 'cost_of_goods_sold', name: 'Cost of Goods Sold' }),
      expect.objectContaining({ kind: 'insert-account', systemKey: 'cost_of_goods_sold', name: 'Cost of Goods Sold' }),
    ]));
    expect(actions.some((action) => action.kind === 'insert-account' && action.systemKey === 'salaries')).toBe(false);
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
};

describe('posting side checks', () => {
  it('accepts Sales after the group is renamed when the sides stay right', () => {
    expect(salesPostingProblem(creditIncome)).toBeNull();
    expect(salesPostingProblem({ ...creditIncome, increaseSide: 'DEBIT' })).toMatch(/increase on credit/);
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

  it('rejects cash taken from Inventory and keeps petty cash out of cheque banks', () => {
    expect(cashAccountProblem({ ...cashFacts, accountKey: 'inventory' }, 'Inventory')).toMatch(/cannot be the account/);
    expect(cashAccountProblem({ ...cashFacts, accountKey: 'cheques_receivable' }, 'Cheques receivable')).toMatch(/cannot be the account/);
    expect(chequeBankProblem(cashFacts, 'Petty cash')).toMatch(/bank account/);
    expect(chequeBankProblem({ ...cashFacts, typeKey: 'bank', accountKey: 'bank' }, 'Bank')).toBeNull();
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
