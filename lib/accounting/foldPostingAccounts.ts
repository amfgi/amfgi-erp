import type { Prisma, PrismaClient } from '@prisma/client';
import { AccountingError } from '@/lib/accounting/service';

type Db = PrismaClient | Prisma.TransactionClient;

export const SHARED_POSTING_KEYS = ['sales', 'cost_of_goods_sold'] as const;

export type FoldAccount = {
  id: string;
  name: string;
  parentId: string | null;
  systemKey: string | null;
  customerId: string | null;
  supplierId: string | null;
  accountTypeId: string;
};

export type FoldParent = {
  id: string;
  name: string;
  accountTypeId: string;
};

export type PostingFoldPlan =
  | { ok: true; lineMoves: Array<{ fromId: string; toId: string }>; deleteIds: string[] }
  | { ok: false; error: string };

function descendantsOf(rootId: string, accounts: FoldAccount[]): FoldAccount[] {
  const children = new Map<string, FoldAccount[]>();
  for (const account of accounts) {
    if (!account.parentId) continue;
    const list = children.get(account.parentId) ?? [];
    list.push(account);
    children.set(account.parentId, list);
  }
  const out: FoldAccount[] = [];
  const stack = [...(children.get(rootId) ?? [])];
  const seen = new Set<string>();
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current || seen.has(current.id)) continue;
    seen.add(current.id);
    out.push(current);
    for (const child of children.get(current.id) ?? []) stack.push(child);
  }
  return out;
}

function deleteOrder(rootId: string, rows: FoldAccount[]): string[] {
  const pending = new Set(rows.map((row) => row.id));
  const parentOf = new Map(rows.map((row) => [row.id, row.parentId]));
  const ordered: string[] = [];
  while (pending.size > 0) {
    const leaves = [...pending].filter((id) => {
      for (const other of pending) {
        if (parentOf.get(other) === id) return false;
      }
      return true;
    });
    if (leaves.length === 0) {
      return [rootId];
    }
    for (const id of leaves) {
      ordered.push(id);
      pending.delete(id);
    }
  }
  return ordered;
}

/** Moves journal lines onto Sales of Product Income or Cost of sales, then deletes the descendants. */
export function planPostingAccountFold(parents: FoldParent[], accounts: FoldAccount[]): PostingFoldPlan {
  const lineMoves: Array<{ fromId: string; toId: string }> = [];
  const deleteIds: string[] = [];
  for (const parent of parents) {
    const rows = descendantsOf(parent.id, accounts);
    for (const row of rows) {
      if (row.systemKey || row.customerId || row.supplierId || row.accountTypeId !== parent.accountTypeId) {
        return { ok: false, error: `${row.name} is under ${parent.name}. Move it before posting.` };
      }
      lineMoves.push({ fromId: row.id, toId: parent.id });
    }
    const ordered = deleteOrder(parent.id, rows);
    if (ordered.includes(parent.id)) {
      return { ok: false, error: `${parent.name} still has a subaccount. Move it before posting.` };
    }
    deleteIds.push(...ordered);
  }
  return { ok: true, lineMoves, deleteIds };
}

export async function postingParentsHaveDescendants(db: Db, companyId: string): Promise<boolean> {
  const parents = await db.ledgerAccount.findMany({
    where: { companyId, systemKey: { in: [...SHARED_POSTING_KEYS] } },
    select: { id: true },
  });
  if (parents.length === 0) return false;
  const child = await db.ledgerAccount.findFirst({
    where: { companyId, parentId: { in: parents.map((row) => row.id) } },
    select: { id: true },
  });
  return Boolean(child);
}

export async function applyPostingAccountFold(db: Db, companyId: string): Promise<void> {
  const [parents, accounts] = await Promise.all([
    db.ledgerAccount.findMany({
      where: { companyId, systemKey: { in: [...SHARED_POSTING_KEYS] } },
      select: { id: true, name: true, accountTypeId: true },
    }),
    db.ledgerAccount.findMany({
      where: { companyId },
      select: {
        id: true,
        name: true,
        parentId: true,
        systemKey: true,
        customerId: true,
        supplierId: true,
        accountTypeId: true,
      },
    }),
  ]);
  const plan = planPostingAccountFold(parents, accounts);
  if (!plan.ok) throw new AccountingError(plan.error);
  if (plan.deleteIds.length === 0) return;

  const fromByParent = new Map<string, string[]>();
  for (const move of plan.lineMoves) {
    const list = fromByParent.get(move.toId) ?? [];
    list.push(move.fromId);
    fromByParent.set(move.toId, list);
  }
  for (const [parentId, fromIds] of fromByParent) {
    await db.journalLine.updateMany({
      where: { companyId, accountId: { in: fromIds } },
      data: { accountId: parentId },
    });
  }
  await db.material.updateMany({
    where: { companyId, incomeAccountId: { in: plan.deleteIds } },
    data: { incomeAccountId: null },
  });
  await db.material.updateMany({
    where: { companyId, cogsAccountId: { in: plan.deleteIds } },
    data: { cogsAccountId: null },
  });

  const parentOf = new Map(accounts.map((row) => [row.id, row.parentId]));
  const pending = [...plan.deleteIds];
  while (pending.length > 0) {
    const still = new Set(pending);
    const leaves = pending.filter((id) => {
      for (const other of still) {
        if (parentOf.get(other) === id) return false;
      }
      return true;
    });
    if (leaves.length === 0) {
      throw new AccountingError('Sales of Product Income or Cost of sales still has a subaccount. Move it before posting.');
    }
    await db.ledgerAccount.deleteMany({
      where: { companyId, id: { in: leaves } },
    });
    for (const id of leaves) {
      const index = pending.indexOf(id);
      if (index >= 0) pending.splice(index, 1);
    }
  }
}
