import { changedAccountChoice, writeMaterialLedgerBatch } from '@/lib/accounting/materialLedgers';
import {
  materialAccountProblem,
  planMaterialLeaves,
  type MaterialLedgerAccountSnapshot,
  type MaterialLinkSnapshot,
  type MaterialParentSnapshot,
} from '@/lib/accounting/rules';

const companyId = 'co';

function parent(side: 'income' | 'cost', patch: Partial<MaterialParentSnapshot> = {}): MaterialParentSnapshot {
  const income = side === 'income';
  return {
    id: income ? 'sales' : 'cogs',
    name: income ? 'Sales revenue' : 'Goods cost',
    companyId,
    isActive: true,
    accountTypeId: income ? 'income-type' : 'cogs-type',
    increaseSide: income ? 'CREDIT' : 'DEBIT',
    reportsOn: 'PROFIT_AND_LOSS',
    normalSide: income ? 'CREDIT' : 'DEBIT',
    ...patch,
  };
}

function leaf(patch: Partial<MaterialLedgerAccountSnapshot> & Pick<MaterialLedgerAccountSnapshot, 'id' | 'name' | 'parentId'>): MaterialLedgerAccountSnapshot {
  const income = patch.parentId === 'sales' || patch.parentId === 'folder';
  return {
    companyId,
    isActive: true,
    systemKey: null,
    customerId: null,
    supplierId: null,
    childCount: 0,
    accountTypeId: income ? 'income-type' : 'cogs-type',
    increaseSide: income ? 'CREDIT' : 'DEBIT',
    reportsOn: 'PROFIT_AND_LOSS',
    normalSide: income ? 'CREDIT' : 'DEBIT',
    ...patch,
  };
}

function material(id: string, name: string, patch: Partial<MaterialLinkSnapshot> = {}): MaterialLinkSnapshot {
  return { id, name, incomeAccountId: null, cogsAccountId: null, ...patch };
}

const sales = parent('income');
const cogs = parent('cost');

describe('material ledger planner', () => {
  it('plans both leaves under the keyed parents and does not insert them again', () => {
    const accounts = [
      leaf({ id: 'sales', name: 'Sales revenue', parentId: null, childCount: 1, systemKey: 'sales' }),
      leaf({ id: 'cogs', name: 'Goods cost', parentId: null, childCount: 1, systemKey: 'cost_of_goods_sold', accountTypeId: 'cogs-type', increaseSide: 'DEBIT', normalSide: 'DEBIT' }),
    ];
    const first = planMaterialLeaves({
      materials: [material('m1', 'Resin')],
      accounts,
      incomeParent: sales,
      costParent: cogs,
    });
    expect(first).toEqual([
      { kind: 'insert', materialId: 'm1', side: 'income', name: 'Resin', parentId: 'sales', accountTypeId: 'income-type' },
      { kind: 'insert', materialId: 'm1', side: 'cost', name: 'Resin', parentId: 'cogs', accountTypeId: 'cogs-type' },
    ]);

    const second = planMaterialLeaves({
      materials: [material('m1', 'Resin', { incomeAccountId: 'inc', cogsAccountId: 'cost' })],
      accounts,
      incomeParent: sales,
      costParent: cogs,
    });
    expect(second).toEqual([]);
  });

  it('accepts the sales total when it has no children and rejects a folder', () => {
    const folder = leaf({ id: 'folder', name: 'Products', parentId: 'sales', childCount: 1 });
    const deep = leaf({ id: 'deep', name: 'Resin sales', parentId: 'folder' });
    const salesAccount = leaf({
      id: 'sales',
      name: 'Sales revenue',
      parentId: null,
      systemKey: 'sales',
      accountTypeId: 'income-type',
      increaseSide: 'CREDIT',
      normalSide: 'CREDIT',
    });
    const otherIncome = leaf({
      id: 'services',
      name: 'Services',
      parentId: null,
      systemKey: 'services',
      accountTypeId: 'income-type',
      increaseSide: 'CREDIT',
      normalSide: 'CREDIT',
    });
    const chain = [
      { id: 'sales', parentId: null },
      { id: 'folder', parentId: 'sales' },
      { id: 'deep', parentId: 'folder' },
      { id: 'services', parentId: null },
    ];
    expect(materialAccountProblem('income', salesAccount, sales, chain)).toBeNull();
    expect(materialAccountProblem('income', otherIncome, sales, chain)).toBeNull();
    expect(materialAccountProblem('income', folder, sales, chain)).toMatch(/has subaccounts/);
    expect(materialAccountProblem('income', deep, sales, chain)).toBeNull();
  });

  it('does not reuse a party ledger, a keyed account, a non-leaf, an inactive namesake, or another material leaf', () => {
    const accounts = [
      leaf({ id: 'party', name: 'Resin', parentId: 'sales', customerId: 'cust' }),
      leaf({ id: 'keyed', name: 'Gelcoat', parentId: 'sales', systemKey: 'other' }),
      leaf({ id: 'branch', name: 'Pigment', parentId: 'sales', childCount: 2 }),
      leaf({ id: 'asleep', name: 'Catalyst', parentId: 'sales', isActive: false }),
      leaf({ id: 'owned', name: 'Mat', parentId: 'cogs', accountTypeId: 'cogs-type', increaseSide: 'DEBIT', normalSide: 'DEBIT' }),
    ];
    const actions = planMaterialLeaves({
      materials: [
        material('m-resin', 'Resin'),
        material('m-gel', 'Gelcoat'),
        material('m-pig', 'Pigment'),
        material('m-cat', 'Catalyst'),
        material('m-mat', 'Mat'),
      ],
      accounts,
      incomeParent: sales,
      costParent: cogs,
      ownedAccountIds: ['owned'],
    });
    expect(actions.filter((action) => action.kind === 'link')).toEqual([]);
    expect(actions.filter((action) => action.side === 'income')).toEqual([
      { kind: 'insert', materialId: 'm-mat', side: 'income', name: 'Mat', parentId: 'sales', accountTypeId: 'income-type' },
    ]);
    expect(actions.filter((action) => action.materialId === 'm-mat' && action.side === 'cost')).toEqual([]);
  });

  it('skips a taken name, keeps filling later materials, and does not guess between two matches', () => {
    const accounts = [
      leaf({ id: 'blocked', name: 'Resin', parentId: 'sales', customerId: 'cust' }),
      leaf({ id: 'one', name: 'Mat', parentId: 'sales' }),
      leaf({ id: 'two', name: 'Mat', parentId: 'folder' }),
      leaf({ id: 'folder', name: 'Products', parentId: 'sales', childCount: 1 }),
    ];
    const actions = planMaterialLeaves({
      materials: [
        material('a-resin', 'Resin'),
        material('b-clear', 'Clear'),
        material('c-mat', 'Mat'),
      ],
      accounts,
      incomeParent: sales,
      costParent: cogs,
    });
    expect(actions.filter((action) => action.materialId === 'a-resin' && action.side === 'income')).toEqual([]);
    expect(actions).toContainEqual({
      kind: 'insert',
      materialId: 'b-clear',
      side: 'income',
      name: 'Clear',
      parentId: 'sales',
      accountTypeId: 'income-type',
    });
    expect(actions.some((action) => action.materialId === 'c-mat' && action.side === 'income')).toBe(false);

    const claimed = planMaterialLeaves({
      materials: [material('first', 'Resin'), material('second', 'resin')],
      accounts: [],
      incomeParent: sales,
      costParent: cogs,
    });
    expect(claimed.filter((action) => action.side === 'income')).toEqual([
      { kind: 'insert', materialId: 'first', side: 'income', name: 'Resin', parentId: 'sales', accountTypeId: 'income-type' },
    ]);

    const blockedFirst = planMaterialLeaves({
      materials: [material('a-resin', 'Resin'), material('b-clear', 'Clear')],
      accounts: [
        leaf({ id: 'party-income', name: 'Resin', parentId: 'sales', customerId: 'cust' }),
        leaf({ id: 'party-cost', name: 'Resin', parentId: 'cogs', supplierId: 'sup', accountTypeId: 'cogs-type', increaseSide: 'DEBIT', normalSide: 'DEBIT' }),
      ],
      incomeParent: sales,
      costParent: cogs,
      limit: 1,
    });
    expect(blockedFirst.some((action) => action.materialId === 'b-clear')).toBe(true);
  });

  it('rejects a bank account for income and accepts an active sales leaf', () => {
    const bank = leaf({
      id: 'bank',
      name: 'Bank',
      parentId: null,
      accountTypeId: 'bank-type',
      increaseSide: 'DEBIT',
      reportsOn: 'BALANCE_SHEET',
      normalSide: 'DEBIT',
    });
    const salesLeaf = leaf({ id: 'leaf', name: 'Resin', parentId: 'sales' });
    const chain = [
      { id: 'sales', parentId: null },
      { id: 'bank', parentId: null },
      { id: 'leaf', parentId: 'sales' },
    ];
    expect(materialAccountProblem('income', bank, sales, chain)).toMatch(/profit and loss/);
    expect(materialAccountProblem('income', salesLeaf, sales, chain)).toBeNull();
    const inventory = leaf({
      id: 'inv',
      name: 'Inventory',
      parentId: null,
      systemKey: 'inventory',
      accountTypeId: 'income-type',
      increaseSide: 'CREDIT',
      reportsOn: 'PROFIT_AND_LOSS',
      normalSide: 'CREDIT',
    });
    expect(materialAccountProblem('income', inventory, sales, chain)).toMatch(/cannot be used/);
    const cogsAccount = leaf({
      id: 'cogs',
      name: 'Cost of sales',
      parentId: null,
      systemKey: 'cost_of_goods_sold',
      accountTypeId: 'cogs-type',
      increaseSide: 'DEBIT',
      normalSide: 'DEBIT',
    });
    expect(materialAccountProblem('cost', cogsAccount, cogs, chain)).toBeNull();
  });

  it('does not insert when the parent increase side is wrong', () => {
    const actions = planMaterialLeaves({
      materials: [material('m1', 'Resin')],
      accounts: [],
      incomeParent: parent('income', { increaseSide: 'DEBIT' }),
      costParent: parent('cost', { increaseSide: 'CREDIT' }),
    });
    expect(actions).toEqual([]);
  });

  it('does not insert a ledger per material', async () => {
    await expect(writeMaterialLedgerBatch({} as never, 'co')).resolves.toBe(0);
  });

  it('treats the same id and a null update as no new choice', () => {
    expect(changedAccountChoice('leaf', 'leaf')).toBeUndefined();
    expect(changedAccountChoice(null, 'leaf')).toBeUndefined();
    expect(changedAccountChoice(undefined, 'leaf')).toBeUndefined();
    expect(changedAccountChoice('other', 'leaf')).toBe('other');
  });
});
