import { randomUUID } from 'crypto';
import type { Prisma, PrismaClient } from '@prisma/client';

import { childAccountName } from '@/lib/accounting/accountPath';
import { receivableControlProblem, type PostingSideFacts } from '@/lib/accounting/rules';
import { CUSTOMER_LEDGER_CHOICE, customerLedgerNameClash } from '@/lib/sales/invoicePosting';

type Db = Prisma.TransactionClient | PrismaClient;

export class ReceivableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReceivableError';
  }
}

export type ReceivableChoice =
  | { mode: 'own' }
  | { mode: 'existing'; accountId: string };

export type ReceivablePerson = { id: string; name: string };

export type CustomerReceivableLink = {
  mode: 'own' | 'existing' | 'none';
  accountId: string | null;
  accountName: string | null;
  inactive: boolean;
  sharedWith: ReceivablePerson[];
  dedicated: {
    accountId: string;
    accountName: string;
    inactive: boolean;
    sharedWith: ReceivablePerson[];
  } | null;
};

export type ReceivableLedgerChoice = {
  id: string;
  name: string;
  code: string | null;
  sharedWith: ReceivablePerson[];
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
  customerId: string | null;
};

const MISSING_CONTROL = 'The Accounts Receivable account is missing on the chart. Add it before using a customer ledger.';
const NOT_A_LEAF = 'Choose a receivable ledger. Accounts Receivable itself cannot be the customer ledger.';
const INACTIVE_LEAF = 'This receivable ledger is inactive. Choose an active one.';
const BLANK_CHOICE = 'Choose a receivable ledger.';
const NAME_NEEDED = 'The customer needs a name before a ledger can be created.';
const POSTING_BLOCKED = 'This customer’s receivable ledger cannot take an invoice. Choose an active receivable ledger on the customer first.';

export function emptyReceivableLink(): CustomerReceivableLink {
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
  return receivableControlProblem(control);
}

export function leafFactsProblem(leaf: Omit<LeafFacts, 'name' | 'code' | 'customerId'> | null, controlId: string, controlTypeId: string): string | null {
  if (!leaf) return NOT_A_LEAF;
  if (!leaf.isActive) return INACTIVE_LEAF;
  if (leaf.id === controlId || leaf.parentId !== controlId || leaf.childCount > 0 || leaf.accountTypeId !== controlTypeId) {
    return NOT_A_LEAF;
  }
  return null;
}

export function customerLedgerMode(input: {
  receivableAccountId: string | null;
  ownedLedgerId: string | null;
}): 'own' | 'existing' | 'none' {
  if (input.receivableAccountId) {
    if (input.ownedLedgerId && input.receivableAccountId === input.ownedLedgerId) return 'own';
    return 'existing';
  }
  if (input.ownedLedgerId) return 'own';
  return 'none';
}

export type PostingDecision =
  | { kind: 'use'; accountId: string; fillPointer: boolean }
  | { kind: 'create' }
  | { kind: 'error' };

/** Linked is set when the customer pointer is non-empty, even if that account cannot be posted to. */
export function postingDecision(
  linked: { id: string; usable: boolean } | null,
  owned: { id: string; usable: boolean } | null,
): PostingDecision {
  if (linked) {
    if (!linked.usable) return { kind: 'error' };
    return { kind: 'use', accountId: linked.id, fillPointer: false };
  }
  if (owned) {
    if (!owned.usable) return { kind: 'error' };
    return { kind: 'use', accountId: owned.id, fillPointer: true };
  }
  return { kind: 'create' };
}

export function convertChoiceProblem(requestedId: string, resolvedId: string): string | null {
  const choice = requestedId.trim();
  if (!choice || choice === CUSTOMER_LEDGER_CHOICE) return null;
  if (choice !== resolvedId) {
    return 'This invoice posts to the customer’s receivable ledger. Change the customer ledger before converting.';
  }
  return null;
}

function nameClashMessage(name: string): string {
  return `An account named ${name} already exists under Accounts Receivable.`;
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
  customerId: true,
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
  customerId: string | null;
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
    customerId: row.customerId,
  };
}

async function findControl(db: Db, companyId: string): Promise<ControlFacts | null> {
  const row = await db.ledgerAccount.findFirst({
    where: { companyId, systemKey: 'accounts_receivable' },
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
  if (problem || !control) throw new ReceivableError(problem ?? MISSING_CONTROL);
  return control;
}

function ledgerName(leaf: LeafFacts, control: ControlFacts): string {
  return leaf.parentId === control.id ? childAccountName(control.name, leaf.name) : leaf.name;
}

function usable(leaf: LeafFacts | null, control: ControlFacts): boolean {
  return leafFactsProblem(leaf, control.id, control.accountTypeId) === null;
}

async function peopleForAccounts(db: Db, companyId: string, accounts: LeafFacts[]): Promise<Array<{ id: string; name: string; receivableAccountId: string | null }>> {
  const accountIds = accounts.map((account) => account.id);
  const ownerIds = accounts.map((account) => account.customerId).filter((id): id is string => Boolean(id));
  if (accountIds.length === 0 && ownerIds.length === 0) return [];
  return db.customer.findMany({
    where: {
      companyId,
      OR: [
        ...(accountIds.length > 0 ? [{ receivableAccountId: { in: accountIds } }] : []),
        ...(ownerIds.length > 0 ? [{ id: { in: ownerIds } }] : []),
      ],
    },
    select: { id: true, name: true, receivableAccountId: true },
  });
}

function sharedWith(account: LeafFacts, people: Array<{ id: string; name: string; receivableAccountId: string | null }>, exceptCustomerId: string | null): ReceivablePerson[] {
  const seen = new Set<string>();
  const rows: ReceivablePerson[] = [];
  for (const person of people) {
    const usesAccount = person.receivableAccountId === account.id || person.id === account.customerId;
    if (!usesAccount || person.id === exceptCustomerId || seen.has(person.id)) continue;
    seen.add(person.id);
    rows.push({ id: person.id, name: person.name });
  }
  rows.sort((a, b) => a.name.localeCompare(b.name));
  return rows;
}

function dedicatedView(account: LeafFacts, control: ControlFacts, people: Array<{ id: string; name: string; receivableAccountId: string | null }>, customerId: string) {
  return {
    accountId: account.id,
    accountName: ledgerName(account, control),
    inactive: !usable(account, control),
    sharedWith: sharedWith(account, people, customerId),
  };
}

export async function receivableLinksForCustomers(
  db: Db,
  companyId: string,
  customers: Array<{ id: string; receivableAccountId: string | null }>,
): Promise<Map<string, CustomerReceivableLink>> {
  const result = new Map<string, CustomerReceivableLink>();
  if (customers.length === 0) return result;
  const control = await findControl(db, companyId);
  const customerIds = customers.map((customer) => customer.id);
  const ownedRows = await db.ledgerAccount.findMany({
    where: { companyId, customerId: { in: customerIds } },
    select: leafSelect,
  });
  const ownedByCustomer = new Map<string, LeafFacts>();
  for (const row of ownedRows) {
    const leaf = leafFrom(row);
    if (leaf?.customerId) ownedByCustomer.set(leaf.customerId, leaf);
  }
  const pointerIds = [...new Set(customers.map((customer) => customer.receivableAccountId).filter((id): id is string => Boolean(id)))];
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

  for (const customer of customers) {
    const owned = ownedByCustomer.get(customer.id) ?? null;
    const mode = customerLedgerMode({
      receivableAccountId: customer.receivableAccountId,
      ownedLedgerId: owned?.id ?? null,
    });
    if (mode === 'none' || !control) {
      result.set(customer.id, emptyReceivableLink());
      continue;
    }
    const currentId = mode === 'own' ? (customer.receivableAccountId ?? owned?.id ?? null) : customer.receivableAccountId;
    const current = currentId ? accounts.get(currentId) ?? null : null;
    const dedicated = owned ? dedicatedView(owned, control, people, customer.id) : null;
    if (!current) {
      result.set(customer.id, {
        mode,
        accountId: currentId,
        accountName: null,
        inactive: true,
        sharedWith: [],
        dedicated,
      });
      continue;
    }
    result.set(customer.id, {
      mode,
      accountId: current.id,
      accountName: ledgerName(current, control),
      inactive: !usable(current, control),
      sharedWith: sharedWith(current, people, customer.id),
      dedicated,
    });
  }
  return result;
}

export async function listReceivableLedgerChoices(
  db: Db,
  companyId: string,
  exceptCustomerId?: string | null,
): Promise<ReceivableLedgerChoice[]> {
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
    sharedWith: sharedWith(leaf, people, exceptCustomerId ?? null),
  }));
}

export async function assignCustomerReceivable(db: Db, companyId: string, customerId: string, choice: ReceivableChoice): Promise<void> {
  const customer = await db.customer.findFirst({
    where: { id: customerId, companyId },
    select: { id: true, name: true, receivableAccountId: true },
  });
  if (!customer) throw new ReceivableError('Customer not found.');
  const owned = await db.ledgerAccount.findFirst({
    where: { companyId, customerId },
    select: { id: true },
  });

  if (choice.mode === 'existing') {
    const accountId = choice.accountId.trim();
    if (!accountId) throw new ReceivableError(BLANK_CHOICE);
    if (customer.receivableAccountId === accountId) return;
    if (owned && owned.id === accountId) {
      await db.customer.update({ where: { id: customer.id }, data: { receivableAccountId: owned.id } });
      return;
    }
    const control = requireControl(await findControl(db, companyId));
    const leaf = await findLeaf(db, companyId, accountId);
    const problem = leafFactsProblem(leaf, control.id, control.accountTypeId);
    if (problem || !leaf) throw new ReceivableError(problem ?? NOT_A_LEAF);
    await db.customer.update({ where: { id: customer.id }, data: { receivableAccountId: leaf.id } });
    return;
  }

  if (owned) {
    await db.customer.update({ where: { id: customer.id }, data: { receivableAccountId: owned.id } });
    return;
  }

  const control = requireControl(await findControl(db, companyId));
  const name = customer.name.trim();
  if (!name) throw new ReceivableError(NAME_NEEDED);
  const sameName = await db.ledgerAccount.findFirst({
    where: { companyId, parentId: control.id, name: { equals: name, mode: 'insensitive' } },
    select: { id: true, customerId: true },
  });
  if (sameName && customerLedgerNameClash(sameName.customerId, customerId)) {
    throw new ReceivableError(nameClashMessage(name));
  }
  if (sameName?.customerId === customerId) {
    await db.customer.update({ where: { id: customer.id }, data: { receivableAccountId: sameName.id } });
    return;
  }
  const created = await db.ledgerAccount.create({
    data: {
      id: randomUUID(),
      companyId,
      accountTypeId: control.accountTypeId,
      parentId: control.id,
      customerId,
      name,
      isActive: true,
    },
    select: { id: true },
  });
  await db.customer.update({ where: { id: customer.id }, data: { receivableAccountId: created.id } });
}

export async function resolveReceivableForPosting(db: Db, companyId: string, customerId: string): Promise<string> {
  const customer = await db.customer.findFirst({
    where: { id: customerId, companyId },
    select: { id: true, receivableAccountId: true },
  });
  if (!customer) throw new ReceivableError('Choose a customer.');
  const control = await findControl(db, companyId);
  const ownedRow = await db.ledgerAccount.findFirst({
    where: { companyId, customerId },
    select: leafSelect,
  });
  const owned = leafFrom(ownedRow);
  const linkedLeaf = customer.receivableAccountId ? await findLeaf(db, companyId, customer.receivableAccountId) : null;
  const linked = customer.receivableAccountId
    ? { id: customer.receivableAccountId, usable: Boolean(control) && usable(linkedLeaf, control as ControlFacts) }
    : null;
  const ownedUse = owned
    ? { id: owned.id, usable: Boolean(control) && usable(owned, control as ControlFacts) }
    : null;
  const decision = postingDecision(linked, ownedUse);
  if (decision.kind === 'error') throw new ReceivableError(POSTING_BLOCKED);
  if (decision.kind === 'use') {
    if (decision.fillPointer) {
      await db.customer.update({ where: { id: customer.id }, data: { receivableAccountId: decision.accountId } });
    }
    return decision.accountId;
  }
  await assignCustomerReceivable(db, companyId, customerId, { mode: 'own' });
  const updated = await db.customer.findFirst({
    where: { id: customer.id, companyId },
    select: { receivableAccountId: true },
  });
  if (!updated?.receivableAccountId) throw new ReceivableError(POSTING_BLOCKED);
  return updated.receivableAccountId;
}
