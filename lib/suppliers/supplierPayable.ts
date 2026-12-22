import { randomUUID } from 'crypto';
import type { Prisma, PrismaClient } from '@prisma/client';

import { childAccountName } from '@/lib/accounting/accountPath';
import { payableControlProblem, type PostingSideFacts } from '@/lib/accounting/rules';

type Db = Prisma.TransactionClient | PrismaClient;

export class PayableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PayableError';
  }
}

export type PayableChoice =
  | { mode: 'own' }
  | { mode: 'existing'; accountId: string };

export type PayablePerson = { id: string; name: string };

export type SupplierPayableLink = {
  mode: 'own' | 'existing' | 'none';
  accountId: string | null;
  accountName: string | null;
  inactive: boolean;
  sharedWith: PayablePerson[];
  dedicated: {
    accountId: string;
    accountName: string;
    inactive: boolean;
    sharedWith: PayablePerson[];
  } | null;
};

export type PayableLedgerChoice = {
  id: string;
  name: string;
  code: string | null;
  sharedWith: PayablePerson[];
};

type ControlFacts = PostingSideFacts & {
  id: string;
  name: string;
  accountTypeId: string;
};

type LeafFacts = {
  id: string;
  name: string;
  code: string | null;
  isActive: boolean;
  parentId: string | null;
  accountTypeId: string;
  childCount: number;
  supplierId: string | null;
};

const MISSING_CONTROL = 'The Accounts Payable (A/P) account is missing on the chart. Add it before using a supplier ledger.';
const NOT_A_LEAF = 'Choose a payable ledger. Accounts Payable (A/P) itself cannot be the supplier ledger.';
const INACTIVE_LEAF = 'This payable ledger is inactive. Choose an active one.';
const BLANK_CHOICE = 'Choose a payable ledger.';
const NAME_NEEDED = 'The supplier needs a name before a ledger can be created.';
const POSTING_BLOCKED = 'This supplier’s payable ledger cannot take a bill. Choose an active payable ledger on the supplier first.';

export function emptyPayableLink(): SupplierPayableLink {
  return {
    mode: 'none',
    accountId: null,
    accountName: null,
    inactive: false,
    sharedWith: [],
    dedicated: null,
  };
}

export function controlFactsProblem(control: PostingSideFacts | null): string | null {
  return payableControlProblem(control);
}

export function leafFactsProblem(leaf: Omit<LeafFacts, 'name' | 'code' | 'supplierId'> | null, controlId: string, controlTypeId: string): string | null {
  if (!leaf) return NOT_A_LEAF;
  if (!leaf.isActive) return INACTIVE_LEAF;
  if (leaf.id === controlId || leaf.parentId !== controlId || leaf.childCount > 0 || leaf.accountTypeId !== controlTypeId) {
    return NOT_A_LEAF;
  }
  return null;
}

export function supplierLedgerMode(input: {
  payableAccountId: string | null;
  ownedLedgerId: string | null;
}): 'own' | 'existing' | 'none' {
  if (input.payableAccountId) {
    if (input.ownedLedgerId && input.payableAccountId === input.ownedLedgerId) return 'own';
    return 'existing';
  }
  if (input.ownedLedgerId) return 'own';
  return 'none';
}

type PostingDecision =
  | { kind: 'use'; accountId: string }
  | { kind: 'create' }
  | { kind: 'error' };

/** A set pointer is used as-is. An empty pointer falls back to the owned ledger without writing the supplier row. */
function postingDecision(
  linked: { id: string; usable: boolean } | null,
  owned: { id: string; usable: boolean } | null,
): PostingDecision {
  if (linked) {
    if (!linked.usable) return { kind: 'error' };
    return { kind: 'use', accountId: linked.id };
  }
  if (owned) {
    if (!owned.usable) return { kind: 'error' };
    return { kind: 'use', accountId: owned.id };
  }
  return { kind: 'create' };
}

function nameClash(existingSupplierId: string | null, supplierId: string): boolean {
  return existingSupplierId !== supplierId;
}

function nameClashMessage(name: string): string {
  return `An account named ${name} already exists under Accounts Payable (A/P).`;
}

const controlSelect = {
  id: true,
  name: true,
  isActive: true,
  parentId: true,
  accountTypeId: true,
  accountType: {
    select: {
      increaseSide: true,
      statementGroup: { select: { normalSide: true, reportsOn: true } },
    },
  },
} satisfies Prisma.LedgerAccountSelect;

const leafSelect = {
  id: true,
  name: true,
  code: true,
  isActive: true,
  parentId: true,
  accountTypeId: true,
  supplierId: true,
  _count: { select: { children: true } },
} satisfies Prisma.LedgerAccountSelect;

function controlFrom(row: {
  id: string;
  name: string;
  isActive: boolean;
  parentId: string | null;
  accountTypeId: string;
  accountType: {
    increaseSide: PostingSideFacts['increaseSide'];
    statementGroup: { normalSide: PostingSideFacts['normalSide']; reportsOn: PostingSideFacts['reportsOn'] };
  };
} | null): ControlFacts | null {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    accountTypeId: row.accountTypeId,
    isActive: row.isActive,
    isRoot: row.parentId == null,
    increaseSide: row.accountType.increaseSide,
    reportsOn: row.accountType.statementGroup.reportsOn,
    normalSide: row.accountType.statementGroup.normalSide,
  };
}

function leafFrom(row: {
  id: string;
  name: string;
  code: string | null;
  isActive: boolean;
  parentId: string | null;
  accountTypeId: string;
  supplierId: string | null;
  _count: { children: number };
} | null): LeafFacts | null {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    isActive: row.isActive,
    parentId: row.parentId,
    accountTypeId: row.accountTypeId,
    childCount: row._count.children,
    supplierId: row.supplierId,
  };
}

async function findControl(db: Db, companyId: string): Promise<ControlFacts | null> {
  const row = await db.ledgerAccount.findFirst({
    where: { companyId, systemKey: 'accounts_payable' },
    select: controlSelect,
  });
  return controlFrom(row);
}

async function findLeaf(db: Db, companyId: string, accountId: string): Promise<LeafFacts | null> {
  const row = await db.ledgerAccount.findFirst({
    where: { id: accountId, companyId },
    select: leafSelect,
  });
  return leafFrom(row);
}

function requireControl(control: ControlFacts | null): ControlFacts {
  const problem = controlFactsProblem(control);
  if (problem || !control) throw new PayableError(problem ?? MISSING_CONTROL);
  return control;
}

function ledgerName(leaf: LeafFacts, control: ControlFacts): string {
  return leaf.parentId === control.id ? childAccountName(control.name, leaf.name) : leaf.name;
}

function usable(leaf: LeafFacts | null, control: ControlFacts): boolean {
  return leafFactsProblem(leaf, control.id, control.accountTypeId) === null;
}

async function peopleForAccounts(db: Db, companyId: string, accounts: LeafFacts[]): Promise<Array<{ id: string; name: string; payableAccountId: string | null }>> {
  const accountIds = accounts.map((account) => account.id);
  const ownerIds = accounts.map((account) => account.supplierId).filter((id): id is string => Boolean(id));
  if (accountIds.length === 0 && ownerIds.length === 0) return [];
  return db.supplier.findMany({
    where: {
      companyId,
      OR: [
        ...(accountIds.length > 0 ? [{ payableAccountId: { in: accountIds } }] : []),
        ...(ownerIds.length > 0 ? [{ id: { in: ownerIds } }] : []),
      ],
    },
    select: { id: true, name: true, payableAccountId: true },
  });
}

function sharedWith(account: LeafFacts, people: Array<{ id: string; name: string; payableAccountId: string | null }>, exceptSupplierId: string | null): PayablePerson[] {
  const seen = new Set<string>();
  const rows: PayablePerson[] = [];
  for (const person of people) {
    const usesAccount = person.payableAccountId === account.id || person.id === account.supplierId;
    if (!usesAccount || person.id === exceptSupplierId || seen.has(person.id)) continue;
    seen.add(person.id);
    rows.push({ id: person.id, name: person.name });
  }
  rows.sort((a, b) => a.name.localeCompare(b.name));
  return rows;
}

function dedicatedView(account: LeafFacts, control: ControlFacts, people: Array<{ id: string; name: string; payableAccountId: string | null }>, supplierId: string) {
  return {
    accountId: account.id,
    accountName: ledgerName(account, control),
    inactive: !usable(account, control),
    sharedWith: sharedWith(account, people, supplierId),
  };
}

export async function payableLinksForSuppliers(
  db: Db,
  companyId: string,
  suppliers: Array<{ id: string; payableAccountId: string | null }>,
): Promise<Map<string, SupplierPayableLink>> {
  const result = new Map<string, SupplierPayableLink>();
  if (suppliers.length === 0) return result;
  const control = await findControl(db, companyId);
  const supplierIds = suppliers.map((supplier) => supplier.id);
  const ownedRows = await db.ledgerAccount.findMany({
    where: { companyId, supplierId: { in: supplierIds } },
    select: leafSelect,
  });
  const ownedBySupplier = new Map<string, LeafFacts>();
  for (const row of ownedRows) {
    const leaf = leafFrom(row);
    if (leaf?.supplierId) ownedBySupplier.set(leaf.supplierId, leaf);
  }
  const pointerIds = [...new Set(suppliers.map((supplier) => supplier.payableAccountId).filter((id): id is string => Boolean(id)))];
  const missingPointerIds = pointerIds.filter((id) => !ownedRows.some((row) => row.id === id));
  const pointerRows = missingPointerIds.length
    ? await db.ledgerAccount.findMany({
        where: { companyId, id: { in: missingPointerIds } },
        select: leafSelect,
      })
    : [];
  const accounts = new Map<string, LeafFacts>();
  for (const row of [...ownedRows, ...pointerRows]) {
    const leaf = leafFrom(row);
    if (leaf) accounts.set(leaf.id, leaf);
  }
  const people = control ? await peopleForAccounts(db, companyId, [...accounts.values()]) : [];

  for (const supplier of suppliers) {
    const owned = ownedBySupplier.get(supplier.id) ?? null;
    const mode = supplierLedgerMode({
      payableAccountId: supplier.payableAccountId,
      ownedLedgerId: owned?.id ?? null,
    });
    if (mode === 'none' || !control) {
      result.set(supplier.id, emptyPayableLink());
      continue;
    }
    const currentId = mode === 'own' ? (supplier.payableAccountId ?? owned?.id ?? null) : supplier.payableAccountId;
    const current = currentId ? accounts.get(currentId) ?? null : null;
    const dedicated = owned ? dedicatedView(owned, control, people, supplier.id) : null;
    if (!current) {
      result.set(supplier.id, {
        mode,
        accountId: currentId,
        accountName: null,
        inactive: true,
        sharedWith: [],
        dedicated,
      });
      continue;
    }
    result.set(supplier.id, {
      mode,
      accountId: current.id,
      accountName: ledgerName(current, control),
      inactive: !usable(current, control),
      sharedWith: sharedWith(current, people, supplier.id),
      dedicated,
    });
  }
  return result;
}

export async function listPayableLedgerChoices(
  db: Db,
  companyId: string,
  exceptSupplierId?: string | null,
): Promise<PayableLedgerChoice[]> {
  const control = await findControl(db, companyId);
  if (!control || controlFactsProblem(control)) return [];
  const rows = await db.ledgerAccount.findMany({
    where: { companyId, parentId: control.id, isActive: true },
    select: leafSelect,
    orderBy: { name: 'asc' },
  });
  const leaves = rows.map((row) => leafFrom(row)).filter((leaf): leaf is LeafFacts => leaf !== null && usable(leaf, control));
  const people = await peopleForAccounts(db, companyId, leaves);
  return leaves.map((leaf) => ({
    id: leaf.id,
    name: ledgerName(leaf, control),
    code: leaf.code,
    sharedWith: sharedWith(leaf, people, exceptSupplierId ?? null),
  }));
}

export async function assignSupplierPayable(db: Db, companyId: string, supplierId: string, choice: PayableChoice): Promise<void> {
  const supplier = await db.supplier.findFirst({
    where: { id: supplierId, companyId },
    select: { id: true, name: true, payableAccountId: true },
  });
  if (!supplier) throw new PayableError('Supplier not found.');
  const owned = await db.ledgerAccount.findFirst({
    where: { companyId, supplierId },
    select: { id: true },
  });

  if (choice.mode === 'existing') {
    const accountId = choice.accountId.trim();
    if (!accountId) throw new PayableError(BLANK_CHOICE);
    if (supplier.payableAccountId === accountId) return;
    if (owned && owned.id === accountId) {
      await db.supplier.update({ where: { id: supplier.id }, data: { payableAccountId: owned.id } });
      return;
    }
    const control = requireControl(await findControl(db, companyId));
    const leaf = await findLeaf(db, companyId, accountId);
    const problem = leafFactsProblem(leaf, control.id, control.accountTypeId);
    if (problem || !leaf) throw new PayableError(problem ?? NOT_A_LEAF);
    await db.supplier.update({ where: { id: supplier.id }, data: { payableAccountId: leaf.id } });
    return;
  }

  if (owned) {
    await db.supplier.update({ where: { id: supplier.id }, data: { payableAccountId: owned.id } });
    return;
  }

  const control = requireControl(await findControl(db, companyId));
  const name = supplier.name.trim();
  if (!name) throw new PayableError(NAME_NEEDED);
  const sameName = await db.ledgerAccount.findFirst({
    where: { companyId, parentId: control.id, name: { equals: name, mode: 'insensitive' } },
    select: { id: true, supplierId: true },
  });
  if (sameName && nameClash(sameName.supplierId, supplierId)) {
    throw new PayableError(nameClashMessage(name));
  }
  if (sameName?.supplierId === supplierId) {
    await db.supplier.update({ where: { id: supplier.id }, data: { payableAccountId: sameName.id } });
    return;
  }
  const created = await db.ledgerAccount.create({
    data: {
      id: randomUUID(),
      companyId,
      accountTypeId: control.accountTypeId,
      parentId: control.id,
      supplierId,
      name,
      isActive: true,
    },
    select: { id: true },
  });
  await db.supplier.update({ where: { id: supplier.id }, data: { payableAccountId: created.id } });
}

export async function resolvePayableForPosting(
  db: Db,
  companyId: string,
  supplierId: string,
): Promise<{ accountId: string; supplierName: string }> {
  const supplier = await db.supplier.findFirst({
    where: { id: supplierId, companyId },
    select: { id: true, name: true, payableAccountId: true },
  });
  if (!supplier) throw new PayableError('Supplier not found.');
  const supplierName = supplier.name.trim();
  const control = await findControl(db, companyId);
  const ownedRow = await db.ledgerAccount.findFirst({
    where: { companyId, supplierId },
    select: leafSelect,
  });
  const owned = leafFrom(ownedRow);
  const linkedLeaf = supplier.payableAccountId ? await findLeaf(db, companyId, supplier.payableAccountId) : null;
  const linked = supplier.payableAccountId
    ? { id: supplier.payableAccountId, usable: Boolean(control) && usable(linkedLeaf, control as ControlFacts) }
    : null;
  const ownedUse = owned
    ? { id: owned.id, usable: Boolean(control) && usable(owned, control as ControlFacts) }
    : null;
  const decision = postingDecision(linked, ownedUse);
  if (decision.kind === 'error') throw new PayableError(POSTING_BLOCKED);
  if (decision.kind === 'use') return { accountId: decision.accountId, supplierName };
  await assignSupplierPayable(db, companyId, supplierId, { mode: 'own' });
  const updated = await db.supplier.findFirst({
    where: { id: supplier.id, companyId },
    select: { payableAccountId: true },
  });
  if (!updated?.payableAccountId) throw new PayableError(POSTING_BLOCKED);
  return { accountId: updated.payableAccountId, supplierName };
}

export type SupplierBalanceAccount = {
  id: string;
  name: string;
  ownerName: string | null;
};

export type SupplierBalancePointer = {
  supplierName: string;
  payableAccountId: string;
};

export function supplierBalanceLabel(accountName: string, supplierNames: string[]): string {
  const names = [...new Set(supplierNames.map((name) => name.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  if (names.length === 0) return accountName;
  if (names.length === 1 && names[0].toLowerCase() === accountName.trim().toLowerCase()) return accountName;
  return `${accountName} — ${names.join(', ')}`;
}

export function supplierBalanceReportRows(input: {
  owned: SupplierBalanceAccount[];
  extra: SupplierBalanceAccount[];
  pointers: SupplierBalancePointer[];
  balanceByAccount: Map<string, number>;
}): Array<{ accountId: string; supplierName: string; balanceFils: number }> {
  const seen = new Set<string>();
  const accounts = [...input.owned, ...input.extra].filter((account) => {
    if (seen.has(account.id)) return false;
    seen.add(account.id);
    return true;
  });
  return accounts.map((account) => {
    const names = [
      ...(account.ownerName ? [account.ownerName] : []),
      ...input.pointers.filter((pointer) => pointer.payableAccountId === account.id).map((pointer) => pointer.supplierName),
    ];
    return {
      accountId: account.id,
      supplierName: supplierBalanceLabel(account.name, names),
      balanceFils: input.balanceByAccount.get(account.id) ?? 0,
    };
  });
}
