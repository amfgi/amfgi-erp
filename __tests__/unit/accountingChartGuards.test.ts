jest.mock('@/lib/db/prisma', () => ({
  prisma: {
    ledgerStatementGroup: { findFirst: jest.fn(), delete: jest.fn() },
    ledgerAccountType: { findFirst: jest.fn(), create: jest.fn(), delete: jest.fn() },
    ledgerAccount: { findFirst: jest.fn(), delete: jest.fn() },
    material: { count: jest.fn() },
  },
}));

import { prisma } from '@/lib/db/prisma';
import { createAccountType, deleteAccount, deleteAccountType, deleteStatementGroup, updateAccount } from '@/lib/accounting/service';

const db = prisma as unknown as {
  ledgerStatementGroup: { findFirst: jest.Mock; delete: jest.Mock };
  ledgerAccountType: { findFirst: jest.Mock; create: jest.Mock; delete: jest.Mock };
  ledgerAccount: { findFirst: jest.Mock; delete: jest.Mock };
  material: { count: jest.Mock };
};

describe('chart guards', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('stores a new account type as inactive when Active is unchecked', async () => {
    db.ledgerStatementGroup.findFirst.mockResolvedValue({
      id: 'group',
      normalSide: 'DEBIT',
      reportsOn: 'BALANCE_SHEET',
    });
    db.ledgerAccountType.findFirst.mockResolvedValue(null);
    db.ledgerAccountType.create.mockImplementation(async ({ data }: { data: { isActive: boolean } }) => data);

    await createAccountType({
      companyId: 'co',
      name: 'Workshop',
      statementGroupId: 'group',
      increaseSide: 'DEBIT',
      isActive: false,
    });

    expect(db.ledgerAccountType.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ isActive: false }),
    }));
  });

  it('rejects deleting the Sales account and the Bank type', async () => {
    db.ledgerAccount.findFirst.mockResolvedValue({
      id: 'sales',
      systemKey: 'sales',
      _count: { children: 0, journalLines: 0 },
    });
    await expect(deleteAccount('co', 'sales')).rejects.toThrow(/invoices and bills/);
    expect(db.ledgerAccount.delete).not.toHaveBeenCalled();

    db.ledgerAccountType.findFirst.mockResolvedValue({
      id: 'bank-type',
      systemKey: 'bank',
      _count: { accounts: 0 },
    });
    await expect(deleteAccountType('co', 'bank-type')).rejects.toThrow(/Rename it instead of deleting it/);
    expect(db.ledgerAccountType.delete).not.toHaveBeenCalled();
  });

  it('rejects deactivating a protected account', async () => {
    db.ledgerAccount.findFirst.mockResolvedValue({
      id: 'sales',
      systemKey: 'sales',
      name: 'Sales',
      accountTypeId: 'income',
      children: [],
    });
    await expect(updateAccount({
      companyId: 'co',
      id: 'sales',
      name: 'Sales',
      accountTypeId: 'income',
      isActive: false,
    })).rejects.toThrow(/Leave it active/);
  });

  it('rejects deleting Cost of Goods Sold structure and an account a material uses', async () => {
    db.ledgerStatementGroup.findFirst.mockResolvedValue({
      id: 'cogs-group',
      systemKey: 'cost_of_goods_sold',
      _count: { accountTypes: 0 },
    });
    await expect(deleteStatementGroup('co', 'cogs-group')).rejects.toThrow(/material cost accounts/);

    db.ledgerAccountType.findFirst.mockResolvedValue({
      id: 'cogs-type',
      systemKey: 'cost_of_goods_sold',
      _count: { accounts: 0 },
    });
    await expect(deleteAccountType('co', 'cogs-type')).rejects.toThrow(/material cost accounts/);

    db.ledgerAccount.findFirst.mockResolvedValue({
      id: 'leaf',
      name: 'Resin',
      systemKey: null,
      _count: { children: 0, journalLines: 0 },
    });
    db.material.count.mockResolvedValue(1);
    await expect(deleteAccount('co', 'leaf')).rejects.toThrow(/Change the material/);
    expect(db.ledgerAccount.delete).not.toHaveBeenCalled();
  });
});
