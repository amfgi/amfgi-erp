import { planPostingAccountFold, type FoldAccount, type FoldParent } from '@/lib/accounting/foldPostingAccounts';

function parent(id: string, name: string, accountTypeId: string): FoldParent {
  return { id, name, accountTypeId };
}

function account(patch: Partial<FoldAccount> & Pick<FoldAccount, 'id' | 'name' | 'parentId'>): FoldAccount {
  return {
    systemKey: null,
    customerId: null,
    supplierId: null,
    accountTypeId: 'income',
    ...patch,
  };
}

const sales = parent('sales', 'Sales of Product Income', 'income');
const cogs = parent('cogs', 'Cost of sales', 'cogs-type');

describe('posting account fold', () => {
  it('moves same-type lines onto the system account and deletes the deepest child first', () => {
    const plan = planPostingAccountFold([sales, cogs], [
      account({ id: 'sales', name: 'Sales of Product Income', parentId: null, systemKey: 'sales' }),
      account({ id: 'child', name: 'Resin', parentId: 'sales' }),
      account({ id: 'grand', name: 'Deep resin', parentId: 'child' }),
      account({ id: 'cogs', name: 'Cost of sales', parentId: null, systemKey: 'cost_of_goods_sold', accountTypeId: 'cogs-type' }),
      account({ id: 'cost-child', name: 'Resin', parentId: 'cogs', accountTypeId: 'cogs-type' }),
      account({ id: 'freight', name: 'Freight and delivery - COS', parentId: null, systemKey: 'freight_and_delivery_cos', accountTypeId: 'cogs-type' }),
    ]);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.lineMoves).toEqual([
      { fromId: 'child', toId: 'sales' },
      { fromId: 'grand', toId: 'sales' },
      { fromId: 'cost-child', toId: 'cogs' },
    ]);
    expect(plan.deleteIds).toEqual(['grand', 'child', 'cost-child']);
    expect(plan.deleteIds).not.toContain('freight');
  });

  it('stops when a child uses a different account type', () => {
    const plan = planPostingAccountFold([sales], [
      account({ id: 'child', name: 'Resin', parentId: 'sales', accountTypeId: 'other' }),
    ]);
    expect(plan).toEqual({ ok: false, error: 'Resin is under Sales of Product Income. Move it before posting.' });
  });

  it('stops when a child belongs to a customer', () => {
    const plan = planPostingAccountFold([cogs], [
      account({ id: 'child', name: 'Party', parentId: 'cogs', accountTypeId: 'cogs-type', customerId: 'customer-1' }),
    ]);
    expect(plan.ok).toBe(false);
  });
});
