import { randomUUID } from 'crypto';
import { Prisma, type AccountNormalSide, type FinancialStatementSection } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { loadAccountPathName, loadAccountPathNames } from '@/lib/accounting/accountPath';
import { runningBalances } from '@/lib/accounting/ledgerColumns';
import { filsToDecimalString, isContraType, isCostOfGoodsStructureKey, isPostingTypeKey, isProtectedAccountKey, parseMoney, sharedPostingParentProblem } from '@/lib/accounting/rules';
import { memoText } from '@/lib/accounting/ledgerMemo';
import { loadLedgerMemos } from '@/lib/accounting/loadLedgerMemos';
import { journalLineName, linkJournalParties } from '@/lib/accounting/journalParty';
import { prepareJournalLines, type JournalLineInput, type PreparedJournalLine } from '@/lib/accounting/posting';
import { journalEditBlockReason, journalReverseBlockReason, systemJournalSource } from '@/lib/accounting/journalEditability';
import { nextSerialFromHighest, normalizeDocumentSerialSettings } from '@/lib/sales/documentSerialSettings';
import { isEmployeeChartKey } from '@/lib/accounting/employeeChart';
import { isHiddenAccount, loadSalaryMask, maskedPaths, maskLines, touchesHiddenAccount, type SalaryMask } from '@/lib/accounting/salaryPrivacy';
import { isNonStock } from '@/lib/materials/nonStock';
import { highestIssuedJournalNumber } from '@/lib/sales/nextDocumentSerial';

type Tx = Prisma.TransactionClient;

export class AccountingError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function assertSide(value: string): AccountNormalSide {
  if (value !== 'DEBIT' && value !== 'CREDIT') throw new AccountingError('Choose Debit or Credit.');
  return value;
}

function assertReportsOn(value: string): FinancialStatementSection {
  if (value !== 'BALANCE_SHEET' && value !== 'PROFIT_AND_LOSS') {
    throw new AccountingError('Choose balance sheet or profit and loss.');
  }
  return value;
}

async function assertGroupNameAvailable(companyId: string, name: string, exceptId?: string) {
  const existing = await prisma.ledgerStatementGroup.findFirst({
    where: {
      companyId,
      name: { equals: name, mode: 'insensitive' },
      ...(exceptId ? { NOT: { id: exceptId } } : {}),
    },
    select: { id: true },
  });
  if (existing) throw new AccountingError('A statement group with this name already exists.');
}

export async function listStatementGroups(companyId: string) {
  return prisma.ledgerStatementGroup.findMany({
    where: { companyId },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    include: { _count: { select: { accountTypes: true } } },
  });
}

export async function createStatementGroup(input: {
  companyId: string;
  name: string;
  normalSide: string;
  reportsOn: string;
}) {
  const name = input.name.trim();
  if (!name) throw new AccountingError('Enter a statement group name.');
  const normalSide = assertSide(input.normalSide);
  const reportsOn = assertReportsOn(input.reportsOn);
  await assertGroupNameAvailable(input.companyId, name);
  const last = await prisma.ledgerStatementGroup.findFirst({
    where: { companyId: input.companyId },
    orderBy: { sortOrder: 'desc' },
    select: { sortOrder: true },
  });
  return prisma.ledgerStatementGroup.create({
    data: {
      id: randomUUID(),
      companyId: input.companyId,
      name,
      normalSide,
      reportsOn,
      sortOrder: (last?.sortOrder ?? 0) + 10,
    },
  });
}

export async function updateStatementGroup(input: {
  companyId: string;
  id: string;
  name: string;
  normalSide: string;
  reportsOn: string;
  confirmReportsOn?: boolean;
  confirmNormalSide?: boolean;
}) {
  const current = await prisma.ledgerStatementGroup.findFirst({
    where: { id: input.id, companyId: input.companyId },
  });
  if (!current) throw new AccountingError('Statement group not found.', 404);
  const name = input.name.trim();
  if (!name) throw new AccountingError('Enter a statement group name.');
  const normalSide = assertSide(input.normalSide);
  const reportsOn = assertReportsOn(input.reportsOn);
  if (reportsOn !== current.reportsOn && !input.confirmReportsOn) {
    throw new AccountingError(
      'Changing where this group reports moves its account types between the balance sheet and profit and loss.',
      409,
      'REPORTS_ON_CONFIRM',
    );
  }
  if (normalSide !== current.normalSide && !input.confirmNormalSide) {
    throw new AccountingError(
      'Changing the normal side does not rewrite saved journals. Account types that no longer match become contra accounts.',
      409,
      'NORMAL_SIDE_CONFIRM',
    );
  }
  await assertGroupNameAvailable(input.companyId, name, current.id);
  return prisma.ledgerStatementGroup.update({
    where: { id: current.id },
    data: { name, normalSide, reportsOn },
  });
}

export async function deleteStatementGroup(companyId: string, id: string) {
  const current = await prisma.ledgerStatementGroup.findFirst({
    where: { id, companyId },
    include: { _count: { select: { accountTypes: true } } },
  });
  if (!current) throw new AccountingError('Statement group not found.', 404);
  if (isCostOfGoodsStructureKey(current.systemKey)) {
    throw new AccountingError('This statement group is used by material cost accounts. Rename it instead of deleting it.');
  }
  if (current._count.accountTypes > 0) {
    throw new AccountingError('This group still has account types. Move those types first.');
  }
  await prisma.ledgerStatementGroup.delete({ where: { id: current.id } });
}

async function assertTypeNameAvailable(companyId: string, name: string, exceptId?: string) {
  const existing = await prisma.ledgerAccountType.findFirst({
    where: {
      companyId,
      name: { equals: name, mode: 'insensitive' },
      ...(exceptId ? { NOT: { id: exceptId } } : {}),
    },
    select: { id: true },
  });
  if (existing) throw new AccountingError('An account type with this name already exists.');
}

const typeInclude = { statementGroup: true } as const;

export async function listAccountTypes(companyId: string) {
  return prisma.ledgerAccountType.findMany({
    where: { companyId },
    include: typeInclude,
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  });
}

async function requireStatementGroup(companyId: string, id: string) {
  const group = await prisma.ledgerStatementGroup.findFirst({
    where: { id, companyId },
  });
  if (!group) throw new AccountingError('Choose a statement group.');
  return group;
}

export async function createAccountType(input: {
  companyId: string;
  name: string;
  statementGroupId: string;
  increaseSide: string;
  isActive?: boolean;
  confirmContra?: boolean;
}) {
  const name = input.name.trim();
  if (!name) throw new AccountingError('Enter an account type name.');
  const statementGroup = await requireStatementGroup(input.companyId, input.statementGroupId);
  const increaseSide = assertSide(input.increaseSide);
  if (isContraType(statementGroup.normalSide, increaseSide) && !input.confirmContra) {
    throw new AccountingError(
      'This increase side does not match the statement group. Confirm to save it as a contra account.',
      409,
      'CONTRA_CONFIRM',
    );
  }
  await assertTypeNameAvailable(input.companyId, name);
  const last = await prisma.ledgerAccountType.findFirst({
    where: { companyId: input.companyId },
    orderBy: { sortOrder: 'desc' },
    select: { sortOrder: true },
  });
  return prisma.ledgerAccountType.create({
    data: {
      id: randomUUID(),
      companyId: input.companyId,
      name,
      statementGroupId: statementGroup.id,
      increaseSide,
      isActive: input.isActive !== false,
      sortOrder: (last?.sortOrder ?? 0) + 10,
    },
    include: typeInclude,
  });
}

export async function updateAccountType(input: {
  companyId: string;
  id: string;
  name: string;
  statementGroupId: string;
  increaseSide: string;
  isActive?: boolean;
  confirmContra?: boolean;
  confirmStatementGroup?: boolean;
}) {
  const current = await prisma.ledgerAccountType.findFirst({
    where: { id: input.id, companyId: input.companyId },
    include: typeInclude,
  });
  if (!current) throw new AccountingError('Account type not found.', 404);
  const name = input.name.trim();
  if (!name) throw new AccountingError('Enter an account type name.');
  const statementGroup = await requireStatementGroup(input.companyId, input.statementGroupId);
  const increaseSide = assertSide(input.increaseSide);
  if (statementGroup.reportsOn !== current.statementGroup.reportsOn && !input.confirmStatementGroup) {
    throw new AccountingError(
      'Changing the statement group moves this type between the balance sheet and profit and loss.',
      409,
      'STATEMENT_GROUP_CONFIRM',
    );
  }
  if (isContraType(statementGroup.normalSide, increaseSide) && !input.confirmContra) {
    throw new AccountingError(
      'This increase side does not match the statement group. Confirm to save it as a contra account.',
      409,
      'CONTRA_CONFIRM',
    );
  }
  await assertTypeNameAvailable(input.companyId, name, current.id);
  return prisma.ledgerAccountType.update({
    where: { id: current.id },
    data: {
      name,
      statementGroupId: statementGroup.id,
      increaseSide,
      ...(typeof input.isActive === 'boolean' ? { isActive: input.isActive } : {}),
    },
    include: typeInclude,
  });
}

export async function deleteAccountType(companyId: string, id: string) {
  const current = await prisma.ledgerAccountType.findFirst({
    where: { id, companyId },
    include: { _count: { select: { accounts: true } } },
  });
  if (!current) throw new AccountingError('Account type not found.', 404);
  if (isPostingTypeKey(current.systemKey)) {
    throw new AccountingError('This account type is used by invoices and bills. Rename it instead of deleting it.');
  }
  if (isCostOfGoodsStructureKey(current.systemKey)) {
    throw new AccountingError('This account type is used by material cost accounts. Rename it instead of deleting it.');
  }
  if (current._count.accounts > 0) {
    throw new AccountingError('This type still has accounts. Move or delete those accounts first.');
  }
  await prisma.ledgerAccountType.delete({ where: { id: current.id } });
}

async function parentCreatesCycle(companyId: string, accountId: string, parentId: string) {
  let current: string | null = parentId;
  const seen = new Set<string>();
  while (current) {
    if (current === accountId || seen.has(current)) return true;
    seen.add(current);
    const row: { parentId: string | null } | null = await prisma.ledgerAccount.findFirst({
      where: { id: current, companyId },
      select: { parentId: true },
    });
    current = row?.parentId ?? null;
  }
  return false;
}

async function assertAccountName(companyId: string, name: string, parentId: string | null, exceptId?: string) {
  const existing = await prisma.ledgerAccount.findFirst({
    where: {
      companyId,
      parentId,
      name: { equals: name, mode: 'insensitive' },
      ...(exceptId ? { NOT: { id: exceptId } } : {}),
    },
    select: { id: true },
  });
  if (existing) throw new AccountingError('An account with this name already exists under that parent.');
}

async function assertAccountCode(companyId: string, code: string | null, exceptId?: string) {
  if (!code) return;
  const existing = await prisma.ledgerAccount.findFirst({
    where: {
      companyId,
      code: { equals: code, mode: 'insensitive' },
      ...(exceptId ? { NOT: { id: exceptId } } : {}),
    },
    select: { id: true },
  });
  if (existing) throw new AccountingError('This account number is already used.');
}

function netFils(debit: Prisma.Decimal | null | undefined, credit: Prisma.Decimal | null | undefined) {
  const debitFils = (debit ?? new Prisma.Decimal(0)).mul(100).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toNumber();
  const creditFils = (credit ?? new Prisma.Decimal(0)).mul(100).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toNumber();
  return debitFils - creditFils;
}

export async function listAccounts(companyId: string, canViewSalaries = true) {
  const [accounts, grouped, mask] = await Promise.all([
    prisma.ledgerAccount.findMany({
      where: { companyId },
      include: {
        accountType: true,
        parent: { select: { id: true, name: true } },
        _count: { select: { children: true, journalLines: true } },
      },
      orderBy: [{ name: 'asc' }],
    }),
    prisma.journalLine.groupBy({
      by: ['accountId'],
      where: { companyId, journalEntry: { status: 'SAVED' } },
      _sum: { debit: true, credit: true },
    }),
    loadSalaryMask(prisma, companyId, canViewSalaries),
  ]);
  const balanceByAccount = new Map<string, number>();
  for (const row of grouped) {
    const id = mask?.parentOf.get(row.accountId) ?? row.accountId;
    balanceByAccount.set(id, (balanceByAccount.get(id) ?? 0) + netFils(row._sum.debit, row._sum.credit));
  }
  return accounts.filter((account) => !isHiddenAccount(mask, account.id)).map((account) => ({
    ...account,
    balanceFils: balanceByAccount.get(account.id) ?? 0,
  }));
}

function decimalFils(value: Prisma.Decimal | null | undefined) {
  return (value ?? new Prisma.Decimal(0)).mul(100).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toNumber();
}

/** Saved journal lines for one account and the accounts under it, in the QuickReport column shape. */
export async function accountQuickReport(companyId: string, accountId: string, from: string, to: string, canOpenInvoices = false, canViewSalaries = true) {
  const account = await prisma.ledgerAccount.findFirst({
    where: { id: accountId, companyId },
    include: { accountType: { select: { name: true, increaseSide: true, systemKey: true } } },
  });
  if (!account) throw new AccountingError('Account not found.', 404);
  const start = parseEntryDate(from);
  const end = parseEntryDate(to);
  if (end < start) throw new AccountingError('The end date is before the start date.');
  const [realPaths, descendantIds, mask] = await Promise.all([
    loadAccountPathNames(prisma, companyId),
    collectDescendantIds(prisma, companyId, accountId),
    loadSalaryMask(prisma, companyId, canViewSalaries),
  ]);
  if (isHiddenAccount(mask, accountId)) throw new AccountingError(SALARY_HIDDEN, 403);
  const paths = maskedPaths(mask, realPaths);
  const accountIds = [accountId, ...descendantIds];
  const [before, savedLines] = await Promise.all([
    prisma.journalLine.aggregate({
      where: {
        companyId,
        accountId: { in: accountIds },
        journalEntry: { status: 'SAVED', entryDate: { lt: start } },
      },
      _sum: { debit: true, credit: true },
    }),
    prisma.journalLine.findMany({
      where: {
        companyId,
        accountId: { in: accountIds },
        journalEntry: { status: 'SAVED', entryDate: { gte: start, lte: end } },
      },
      include: {
        customer: { select: { name: true } },
        supplier: { select: { name: true } },
        journalEntry: {
          include: {
            lines: { include: { account: { select: { id: true, name: true, employee: { select: { id: true, fullName: true } } } } } },
          },
        },
      },
      orderBy: [{ journalEntry: { entryDate: 'asc' } }, { journalEntry: { entryNumber: 'asc' } }, { sortOrder: 'asc' }],
    }),
  ]);
  const openingFils = netFils(before._sum.debit, before._sum.credit);
  const lines = mask ? maskReportLines(mask, savedLines) : savedLines;
  const memos = await loadLedgerMemos(prisma, {
    companyId,
    entries: [...new Map(lines.map((line) => [line.journalEntryId, line.journalEntry])).values()],
    paths,
    canOpenInvoices,
  });
  const rows = lines.map((line) => {
    const described = memos.get(line.journalEntryId);
    const memoParts = described?.memo(line.materialId) ?? (line.memo ? [{ text: line.memo }] : []);
    const debitFils = decimalFils(line.debit);
    const creditFils = decimalFils(line.credit);
    const amountFils = account.accountType.increaseSide === 'CREDIT' ? creditFils - debitFils : debitFils - creditFils;
    const others = [...new Set(
      line.journalEntry.lines
        .filter((other) => other.accountId !== line.accountId)
        .map((other) => paths.get(other.accountId) ?? other.account.name)
        .filter((name) => name && name !== paths.get(line.accountId)),
    )];
    return {
      id: line.id,
      type: 'Journal',
      date: line.journalEntry.entryDate.toISOString().slice(0, 10),
      num: line.journalEntry.entryNumber,
      account: paths.get(line.accountId) ?? '',
      // A document's customer or supplier shows by the name they have now, as in the memo.
      name: described?.party ?? (touchesHiddenAccount(mask, line.journalEntry.lines) ? '' : journalLineName(line) || employeeNames(line.journalEntry.lines)),
      memo: memoText(memoParts),
      memoParts,
      split: others.length === 0 ? '' : others.length === 1 ? others[0] : '-SPLIT-',
      debitFils,
      creditFils,
      amountFils,
    };
  });
  const balances = runningBalances(openingFils, rows);
  return {
    accountName: paths.get(account.id) ?? account.name,
    typeName: account.accountType.name,
    isCash: account.accountType.systemKey === 'bank',
    hasSubaccounts: descendantIds.some((id) => !isHiddenAccount(mask, id)),
    from,
    to,
    /** Debit less credit before the From date. */
    openingFils,
    rows: rows.map((row, index) => ({ ...row, balanceFils: balances[index] })),
    totalFils: rows.reduce((sum, row) => sum + row.amountFils, 0),
  };
}

/** Salary lines of one entry become one total for each main account, so no employee's amount shows. */
function maskReportLines<T extends MaskedReportLine>(mask: NonNullable<SalaryMask>, lines: T[]): T[] {
  const byEntry = new Map<string, T[]>();
  for (const line of lines) byEntry.set(line.journalEntryId, [...(byEntry.get(line.journalEntryId) ?? []), line]);
  return [...byEntry.values()].flatMap((rows) => {
    if (!touchesHiddenAccount(mask, rows[0].journalEntry.lines)) return rows;
    const label = systemJournalSource(rows[0].journalEntry) ?? 'Salary or advance';
    const memo = `${label[0].toUpperCase()}${label.slice(1)}`;
    const shown = maskLines(mask, rows);
    return (touchesHiddenAccount(mask, rows) ? shown : rows.map((row) => ({ ...row, partyName: null }))).map((row) => ({ ...row, memo }));
  });
}

type MaskedReportLine = {
  journalEntryId: string;
  accountId: string;
  debit: Prisma.Decimal;
  credit: Prisma.Decimal;
  memo: string | null;
  partyName: string | null;
  journalEntry: { idempotencyKey: string | null; lines: Array<{ accountId: string }> };
};

/** Who a salary or advance entry is about, by the name they have now. */
function employeeNames(lines: Array<{ account: { employee: { id: string; fullName: string } | null } }>): string {
  const people = new Map(lines.flatMap(({ account }) => (account.employee ? [[account.employee.id, account.employee.fullName] as const] : [])));
  if (people.size > 1) return `${people.size} employees`;
  return [...people.values()][0] ?? '';
}

const SALARY_HIDDEN = 'You need the Compensation view permission to open an employee salary or advance.';

/** Stops a user who may not see salaries from changing or copying an entry that has hidden lines. */
async function assertSalariesVisible(companyId: string, journalId: string, canViewSalaries: boolean): Promise<void> {
  if (canViewSalaries) return;
  const hidden = await prisma.journalLine.findFirst({
    where: { companyId, journalEntryId: journalId, account: { employeeId: { not: null } } },
    select: { id: true },
  });
  if (hidden) throw new AccountingError(SALARY_HIDDEN, 403);
}

export async function createAccount(input: {
  companyId: string;
  name: string;
  accountTypeId: string;
  parentId?: string | null;
  code?: string | null;
  description?: string | null;
  note?: string | null;
  isActive?: boolean;
  isPettyCash?: boolean;
}) {
  const name = input.name.trim();
  if (!name) throw new AccountingError('Enter an account name.');
  const accountType = await prisma.ledgerAccountType.findFirst({
    where: { id: input.accountTypeId, companyId: input.companyId },
  });
  if (!accountType) throw new AccountingError('Choose an account type.');
  const parentId = input.parentId?.trim() || null;
  if (parentId) {
    const parent = await prisma.ledgerAccount.findFirst({
      where: { id: parentId, companyId: input.companyId },
    });
    if (!parent) throw new AccountingError('Parent account not found.', 404);
    if (parent.employeeId) throw new AccountingError('An employee account cannot have subaccounts.');
    const sharedParent = sharedPostingParentProblem(parent);
    if (sharedParent) throw new AccountingError(sharedParent);
    if (parent.accountTypeId !== accountType.id) {
      throw new AccountingError('A subaccount must use the same account type as its parent.');
    }
  }
  const code = input.code?.trim() || null;
  await assertAccountName(input.companyId, name, parentId);
  await assertAccountCode(input.companyId, code);
  return prisma.ledgerAccount.create({
    data: {
      id: randomUUID(),
      companyId: input.companyId,
      accountTypeId: accountType.id,
      parentId,
      name,
      code,
      description: input.description?.trim() || null,
      note: input.note?.trim() || null,
      isActive: input.isActive !== false,
      isPettyCash: input.isPettyCash ?? null,
    },
  });
}

export async function updateAccount(input: {
  companyId: string;
  id: string;
  name: string;
  accountTypeId: string;
  parentId?: string | null;
  code?: string | null;
  description?: string | null;
  note?: string | null;
  isActive?: boolean;
  isPettyCash?: boolean;
  applyToChildren?: boolean;
  canViewSalaries?: boolean;
}) {
  const current = await prisma.ledgerAccount.findFirst({
    where: { id: input.id, companyId: input.companyId },
    include: { children: { select: { id: true } } },
  });
  if (!current) throw new AccountingError('Account not found.', 404);
  if (current.employeeId && input.canViewSalaries === false) throw new AccountingError(SALARY_HIDDEN, 403);
  if (input.isActive === false && isProtectedAccountKey(current.systemKey)) {
    throw new AccountingError('This account is used by invoices and bills. Leave it active.');
  }
  if (input.isActive === false && (current.employeeId || isEmployeeChartKey(current.systemKey))) {
    throw new AccountingError('This account is used by employee salaries and advances. Leave it active.');
  }
  const name = input.name.trim();
  if (!name) throw new AccountingError('Enter an account name.');
  const accountType = await prisma.ledgerAccountType.findFirst({
    where: { id: input.accountTypeId, companyId: input.companyId },
    include: { statementGroup: true },
  });
  if (!accountType) throw new AccountingError('Choose an account type.');
  let parentId = input.parentId?.trim() || null;
  if (parentId === current.id) throw new AccountingError('An account cannot be its own parent.');
  if (parentId && await parentCreatesCycle(input.companyId, current.id, parentId)) {
    throw new AccountingError('That parent would make a loop in the chart.');
  }
  if (parentId) {
    const parent = await prisma.ledgerAccount.findFirst({
      where: { id: parentId, companyId: input.companyId },
    });
    if (!parent) throw new AccountingError('Parent account not found.', 404);
    if (parent.employeeId) throw new AccountingError('An employee account cannot have subaccounts.');
    const sharedParent = sharedPostingParentProblem(parent);
    if (sharedParent) throw new AccountingError(sharedParent);
    if (parent.accountTypeId !== accountType.id) parentId = null;
  }
  const typeChanged = accountType.id !== current.accountTypeId;
  if (current.employeeId && (typeChanged || parentId !== current.parentId || name !== current.name)) {
    throw new AccountingError('This account belongs to an employee. Its name and place follow the employee, so change it there.');
  }
  if (typeChanged && isEmployeeChartKey(current.systemKey)) {
    const currentType = await prisma.ledgerAccountType.findUniqueOrThrow({
      where: { id: current.accountTypeId },
      include: { statementGroup: true },
    });
    if (
      accountType.increaseSide !== currentType.increaseSide
      || accountType.statementGroup.normalSide !== currentType.statementGroup.normalSide
      || accountType.statementGroup.reportsOn !== currentType.statementGroup.reportsOn
    ) {
      throw new AccountingError(`Employee salaries and advances post to this account. Choose a type that works the same way as ${currentType.name}.`);
    }
  }
  if (typeChanged && current.children.length > 0 && !input.applyToChildren) {
    throw new AccountingError(
      'This account has subaccounts. Apply the same type to them, or cancel.',
      409,
      'CHILDREN_TYPE',
    );
  }
  const code = input.code?.trim() || null;
  await assertAccountName(input.companyId, name, parentId, current.id);
  await assertAccountCode(input.companyId, code, current.id);

  return prisma.$transaction(async (tx) => {
    const updated = await tx.ledgerAccount.update({
      where: { id: current.id },
      data: {
        name,
        accountTypeId: accountType.id,
        parentId,
        code,
        description: input.description?.trim() || null,
        note: input.note?.trim() || null,
        ...(typeof input.isActive === 'boolean' ? { isActive: input.isActive } : {}),
        ...(typeof input.isPettyCash === 'boolean' ? { isPettyCash: input.isPettyCash } : {}),
      },
    });
    if (typeChanged && input.applyToChildren) {
      const descendantIds = await collectDescendantIds(tx, input.companyId, current.id);
      if (descendantIds.length > 0) {
        await tx.ledgerAccount.updateMany({
          where: { companyId: input.companyId, id: { in: descendantIds } },
          data: { accountTypeId: accountType.id },
        });
      }
    }
    return updated;
  });
}

async function collectDescendantIds(tx: Tx, companyId: string, rootId: string): Promise<string[]> {
  const ids: string[] = [];
  let frontier = [rootId];
  while (frontier.length > 0) {
    const children = await tx.ledgerAccount.findMany({
      where: { companyId, parentId: { in: frontier } },
      select: { id: true },
    });
    frontier = children.map((row) => row.id).filter((id) => !ids.includes(id));
    ids.push(...frontier);
  }
  return ids;
}

export async function deleteAccount(companyId: string, id: string) {
  const current = await prisma.ledgerAccount.findFirst({
    where: { id, companyId },
    include: { _count: { select: { children: true, journalLines: true } } },
  });
  if (!current) throw new AccountingError('Account not found.', 404);
  if (isProtectedAccountKey(current.systemKey)) {
    throw new AccountingError('This account is used by invoices and bills. Rename it instead of deleting it.');
  }
  if (isEmployeeChartKey(current.systemKey)) {
    throw new AccountingError('This account is used by employee salaries and advances. Rename it instead of deleting it.');
  }
  if (current.employeeId) {
    throw new AccountingError('This account belongs to an employee, so it cannot be deleted here.');
  }
  if (current._count.children > 0) {
    throw new AccountingError('This account has subaccounts. Move or delete them first.');
  }
  if (current._count.journalLines > 0) {
    throw new AccountingError('This account is used on a journal. Deactivate it instead of deleting it.');
  }
  const usedByMaterial = await prisma.material.count({
    where: {
      companyId,
      OR: [{ incomeAccountId: current.id }, { cogsAccountId: current.id }, { inventoryAccountId: current.id }],
    },
  });
  if (usedByMaterial > 0) {
    throw new AccountingError('Change the material that uses this account before deleting it.');
  }
  try {
    await prisma.ledgerAccount.delete({ where: { id: current.id } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
      throw new AccountingError('Change the material that uses this account before deleting it.');
    }
    throw error;
  }
}

function todayDateUtc(): Date {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dubai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const [year, month, day] = parts.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function parseEntryDate(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new AccountingError('Enter a valid date.');
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new AccountingError('Enter a valid date.');
  }
  return date;
}

async function journalStartFrom(tx: Tx, companyId: string): Promise<number> {
  const company = await tx.company.findUnique({
    where: { id: companyId },
    select: { documentSerialSettings: true },
  });
  return normalizeDocumentSerialSettings(company?.documentSerialSettings).journal;
}

async function allocateEntryNumber(tx: Tx, companyId: string): Promise<number> {
  const startFrom = await journalStartFrom(tx, companyId);
  const rows = await tx.$queryRaw<Array<{ lastNumber: number }>>`
    WITH bounds AS (
      SELECT GREATEST(
        ${startFrom}::int,
        COALESCE((SELECT MAX("entryNumber") + 1 FROM "JournalEntry" WHERE "companyId" = ${companyId}), 1)
      ) AS first_number
    )
    INSERT INTO "JournalCounter" ("companyId", "lastNumber")
    SELECT ${companyId}, first_number FROM bounds
    ON CONFLICT ("companyId")
    DO UPDATE SET "lastNumber" = GREATEST("JournalCounter"."lastNumber" + 1, EXCLUDED."lastNumber")
    RETURNING "lastNumber"
  `;
  const next = rows[0]?.lastNumber;
  if (!next) throw new AccountingError('Could not assign an entry number.', 500);
  return next;
}

async function assertPostableAccounts(tx: Tx, companyId: string, accountIds: string[]) {
  const unique = [...new Set(accountIds)];
  const accounts = await tx.ledgerAccount.findMany({
    where: { companyId, id: { in: unique } },
    include: { _count: { select: { children: true } } },
  });
  if (accounts.length !== unique.length) throw new AccountingError('One of the accounts was not found.');
  for (const account of accounts) {
    if (!account.isActive) throw new AccountingError(`${await loadAccountPathName(tx, companyId, account)} is inactive. Choose another account.`);
    if (account._count.children > 0) {
      throw new AccountingError(`${await loadAccountPathName(tx, companyId, account)} has subaccounts. Post to a subaccount.`);
    }
  }
}

function lineCreateData(companyId: string, journalEntryId: string, lines: PreparedJournalLine[]) {
  return lines.map((line, index) => ({
    id: randomUUID(),
    companyId,
    journalEntryId,
    accountId: line.accountId,
    sortOrder: index,
    debit: filsToDecimalString(line.debitFils),
    credit: filsToDecimalString(line.creditFils),
    memo: line.memo,
    partyName: line.partyName,
    customerId: line.customerId,
    supplierId: line.supplierId,
    vatItem: line.vatItem,
    billable: line.billable,
    jobLabel: line.jobLabel,
    materialId: line.materialId,
  }));
}

const entryInclude = {
  lines: {
    orderBy: { sortOrder: 'asc' as const },
    include: {
      account: { select: { id: true, name: true } },
      customer: { select: { name: true } },
      supplier: { select: { name: true } },
    },
  },
  attachments: { orderBy: { createdAt: 'asc' as const } },
};

/** Puts the parent accounts in front of each line's account name, such as "Accounts Receivable:Asif Ali". */
function withAccountPaths<T extends { lines: Array<{ accountId: string; account: { name: string } }> }>(
  entries: T[],
  paths: ReadonlyMap<string, string>,
): T[] {
  return entries.map((entry) => ({
    ...entry,
    lines: entry.lines.map((line) => ({
      ...line,
      account: { ...line.account, name: paths.get(line.accountId) ?? line.account.name },
    })),
  }));
}

function searchDate(value: string): Date | null {
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const dmy = value.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  const normalized = iso
    ? `${iso[1]}-${iso[2]}-${iso[3]}`
    : dmy
      ? `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`
      : '';
  if (!normalized) return null;
  try {
    return parseEntryDate(normalized);
  } catch {
    return null;
  }
}

/** One box matches an entry number, date, account, memo, name, job, or amount. */
export async function listJournals(companyId: string, query: string, canViewSalaries = true) {
  const q = query.trim();
  if (!q) return [];
  const mask = await loadSalaryMask(prisma, companyId, canViewSalaries);
  const paths = maskedPaths(mask, await loadAccountPathNames(prisma, companyId));
  const needle = q.toLowerCase().replace(/\s*:\s*/g, ':');
  const accountIds = [...paths].filter(([, name]) => name.toLowerCase().includes(needle)).map(([id]) => id);
  const mainAccountMatches = mask ? accountIds : [];
  const or: Prisma.JournalEntryWhereInput[] = [
    { lines: { some: { memo: { contains: q, mode: 'insensitive' } } } },
    { lines: { some: { partyName: { contains: q, mode: 'insensitive' } } } },
    { lines: { some: { customer: { name: { contains: q, mode: 'insensitive' } } } } },
    { lines: { some: { supplier: { name: { contains: q, mode: 'insensitive' } } } } },
    { lines: { some: { jobLabel: { contains: q, mode: 'insensitive' } } } },
    { lines: { some: { accountId: { in: accountIds } } } },
  ];
  const open: Prisma.JournalEntryWhereInput[] = [];
  if (/^\d+$/.test(q)) open.push({ entryNumber: Number(q) });
  const date = searchDate(q);
  if (date) open.push({ entryDate: date });
  // A name, memo or amount must not find a salary entry for someone who may not see what is in it.
  const salaryEntry: Prisma.JournalEntryWhereInput = { lines: { some: { account: { employeeId: { not: null } } } } };
  const money = parseMoney(q);
  if (money.ok && money.fils > 0) {
    const decimal = filsToDecimalString(money.fils);
    or.push({ lines: { some: { OR: [{ debit: decimal }, { credit: decimal }] } } });
  }
  const entries = await prisma.journalEntry.findMany({
    where: { companyId, OR: [...open, mask ? { OR: or, NOT: salaryEntry } : { OR: or }, { lines: { some: { accountId: { in: mainAccountMatches } } } }] },
    include: entryInclude,
    orderBy: [{ entryNumber: 'desc' }],
    take: 20,
  });
  return withAccountPaths(entries.map((entry) => maskEntry(mask, entry)), paths);
}

/** The entry with each employee line replaced by the total of its main account. `salaryHidden` tells the screen. */
function maskEntry<T extends { lines: Array<Prisma.JournalLineGetPayload<{ include: (typeof entryInclude)['lines']['include'] }>> }>(mask: SalaryMask, entry: T): T & { salaryHidden: boolean } {
  const salaryHidden = touchesHiddenAccount(mask, entry.lines);
  if (!mask || !salaryHidden) return { ...entry, salaryHidden: false };
  const lines = maskLines(mask, entry.lines).map((line) => {
    const parentId = mask.parentOf.get(line.accountId);
    return parentId ? { ...line, accountId: parentId, account: { id: parentId, name: '' } } : line;
  });
  return { ...entry, lines, salaryHidden: true };
}

export async function listAllJournals(companyId: string, canViewSalaries = true) {
  const [entries, paths, mask] = await Promise.all([
    prisma.journalEntry.findMany({
      where: { companyId },
      include: entryInclude,
      orderBy: [{ entryNumber: 'desc' }],
    }),
    loadAccountPathNames(prisma, companyId),
    loadSalaryMask(prisma, companyId, canViewSalaries),
  ]);
  return withAccountPaths(entries.map((entry) => maskEntry(mask, entry)), paths);
}

export async function getJournal(companyId: string, id: string, canViewSalaries = true) {
  const entry = await prisma.journalEntry.findFirst({
    where: { id, companyId },
    include: entryInclude,
  });
  if (!entry) throw new AccountingError('Journal entry not found.', 404);
  const mask = await loadSalaryMask(prisma, companyId, canViewSalaries);
  return withAccountPaths([maskEntry(mask, entry)], await loadAccountPathNames(prisma, companyId))[0];
}

export async function peekNextEntryNumber(companyId: string): Promise<number> {
  const [highest, company] = await Promise.all([
    highestIssuedJournalNumber(prisma, companyId),
    prisma.company.findUnique({
      where: { id: companyId },
      select: { documentSerialSettings: true },
    }),
  ]);
  const startFrom = normalizeDocumentSerialSettings(company?.documentSerialSettings).journal;
  return nextSerialFromHighest(highest, startFrom);
}

/** Saved journal inside the caller's transaction. Does not commit on its own. */
export async function insertSavedJournalTx(
  tx: Tx,
  input: {
    companyId: string;
    userId: string | null;
    entryDate: Date;
    idempotencyKey: string;
    lines: JournalLineInput[];
  },
): Promise<string> {
  const key = input.idempotencyKey.trim();
  if (!key) throw new AccountingError('Save needs an idempotency key.');
  const existing = await tx.journalEntry.findFirst({
    where: { companyId: input.companyId, idempotencyKey: key },
    select: { id: true },
  });
  if (existing) return existing.id;
  const prepared = prepareJournalLines(input.lines);
  if (!prepared.ok) throw new AccountingError(prepared.error);
  await assertPostableAccounts(tx, input.companyId, prepared.lines.map((line) => line.accountId));
  const entryNumber = await allocateEntryNumber(tx, input.companyId);
  const id = randomUUID();
  await tx.journalEntry.create({
    data: {
      id,
      companyId: input.companyId,
      entryNumber,
      entryDate: input.entryDate,
      status: 'SAVED',
      idempotencyKey: key,
      savedAt: new Date(),
      createdById: input.userId,
    },
  });
  await tx.journalLine.createMany({ data: lineCreateData(input.companyId, id, prepared.lines) });
  return id;
}

/**
 * The inventory account each material on these lines uses now. When a material moves to another account its stock
 * value moves too, so undoing an older stock entry has to undo it there. A Non-Stock material's stock value moved to
 * its expense account; a line that was an expense already is undone where it was posted.
 */
async function stockAccountsNow(
  tx: Tx,
  companyId: string,
  lines: Array<{ materialId: string | null; accountId: string }>,
): Promise<Map<string, string>> {
  const materialIds = [...new Set(lines.map((line) => line.materialId).filter((id): id is string => Boolean(id)))];
  const accounts = new Map<string, string>();
  if (materialIds.length === 0) return accounts;
  const [materials, inventory] = await Promise.all([
    tx.material.findMany({
      where: { companyId, id: { in: materialIds } },
      select: { id: true, stockType: true, cogsAccountId: true, inventoryAccountId: true },
    }),
    tx.ledgerAccount.findFirst({ where: { companyId, systemKey: 'inventory' }, select: { id: true } }),
  ]);
  for (const material of materials) {
    if (isNonStock(material.stockType) && !material.inventoryAccountId && material.cogsAccountId) {
      const accountIds = lines.filter((line) => line.materialId === material.id).map((line) => line.accountId);
      const expense = await tx.ledgerAccount.findFirst({
        where: { companyId, id: { in: accountIds }, accountType: { statementGroup: { reportsOn: { not: 'BALANCE_SHEET' } } } },
        select: { id: true },
      });
      accounts.set(material.id, expense?.id ?? material.cogsAccountId);
      continue;
    }
    const accountId = material.inventoryAccountId ?? inventory?.id;
    if (accountId) accounts.set(material.id, accountId);
  }
  return accounts;
}

/** Saved reversal inside the caller's transaction. A draft reversal does not change the trial balance. */
export async function insertSavedReversalTx(
  tx: Tx,
  input: {
    companyId: string;
    userId: string | null;
    sourceId: string;
    idempotencyKey: string;
    entryDate: Date;
  },
): Promise<string> {
  const key = input.idempotencyKey.trim();
  if (!key) throw new AccountingError('Save needs an idempotency key.');
  const existing = await tx.journalEntry.findFirst({
    where: { companyId: input.companyId, idempotencyKey: key },
    select: { id: true },
  });
  if (existing) return existing.id;
  const source = await tx.journalEntry.findFirst({
    where: { id: input.sourceId, companyId: input.companyId },
    include: { lines: { orderBy: { sortOrder: 'asc' } } },
  });
  if (!source) throw new AccountingError('Journal entry not found.', 404);
  if (source.status !== 'SAVED') throw new AccountingError('Save the entry before reversing it.');
  if (source.reversedById) throw new AccountingError('That entry has already been reversed.');
  const entryNumber = await allocateEntryNumber(tx, input.companyId);
  const id = randomUUID();
  await tx.journalEntry.create({
    data: {
      id,
      companyId: input.companyId,
      entryNumber,
      entryDate: input.entryDate,
      status: 'SAVED',
      idempotencyKey: key,
      savedAt: new Date(),
      createdById: input.userId,
      reversedFromId: source.id,
    },
  });
  if (source.lines.length > 0) {
    const stockAccounts = await stockAccountsNow(tx, input.companyId, source.lines);
    await tx.journalLine.createMany({
      data: source.lines.map((line) => ({
        id: randomUUID(),
        companyId: input.companyId,
        journalEntryId: id,
        accountId: (line.materialId && stockAccounts.get(line.materialId)) || line.accountId,
        sortOrder: line.sortOrder,
        debit: line.credit,
        credit: line.debit,
        memo: line.memo,
        partyName: line.partyName,
        customerId: line.customerId,
        supplierId: line.supplierId,
        vatItem: line.vatItem,
        billable: line.billable,
        jobLabel: line.jobLabel,
        materialId: line.materialId,
      })),
    });
  }
  await tx.journalEntry.update({
    where: { id: source.id },
    data: { reversedById: id },
  });
  return id;
}

export async function recordJournal(input: {
  companyId: string;
  userId: string | null;
  entryDate: string;
  idempotencyKey: string;
  lines: JournalLineInput[];
}) {
  const key = input.idempotencyKey.trim();
  if (!key) throw new AccountingError('Save needs an idempotency key.');
  const existingByKey = await prisma.journalEntry.findFirst({
    where: { companyId: input.companyId, idempotencyKey: key },
    include: entryInclude,
  });
  if (existingByKey) return existingByKey;

  const prepared = prepareJournalLines(input.lines);
  if (!prepared.ok) throw new AccountingError(prepared.error);
  const entryDate = parseEntryDate(input.entryDate);

  return prisma.$transaction(async (tx) => {
    const again = await tx.journalEntry.findFirst({
      where: { companyId: input.companyId, idempotencyKey: key },
      include: entryInclude,
    });
    if (again) return again;
    await assertPostableAccounts(tx, input.companyId, prepared.lines.map((line) => line.accountId));
    const entryNumber = await allocateEntryNumber(tx, input.companyId);
    const id = randomUUID();
    await tx.journalEntry.create({
      data: {
        id,
        companyId: input.companyId,
        entryNumber,
        entryDate,
        status: 'SAVED',
        idempotencyKey: key,
        savedAt: new Date(),
        createdById: input.userId,
      },
    });
    const linked = await linkJournalParties(tx, input.companyId, prepared.lines);
    await tx.journalLine.createMany({ data: lineCreateData(input.companyId, id, linked) });
    return tx.journalEntry.findUniqueOrThrow({ where: { id }, include: entryInclude });
  });
}

export async function saveJournal(input: {
  companyId: string;
  id: string;
  userId: string | null;
  entryDate: string;
  idempotencyKey: string;
  lines: JournalLineInput[];
  canViewSalaries?: boolean;
}) {
  await assertSalariesVisible(input.companyId, input.id, input.canViewSalaries !== false);
  const key = input.idempotencyKey.trim();
  if (!key) throw new AccountingError('Save needs an idempotency key.');
  const existingByKey = await prisma.journalEntry.findFirst({
    where: { companyId: input.companyId, idempotencyKey: key },
    include: entryInclude,
  });
  if (existingByKey) return existingByKey;

  const prepared = prepareJournalLines(input.lines);
  if (!prepared.ok) throw new AccountingError(prepared.error);
  const entryDate = parseEntryDate(input.entryDate);

  return prisma.$transaction(async (tx) => {
    const entry = await tx.journalEntry.findFirst({
      where: { id: input.id, companyId: input.companyId },
    });
    if (!entry) throw new AccountingError('Journal entry not found.', 404);
    const blocked = journalEditBlockReason(entry);
    if (blocked) throw new AccountingError(blocked, 409);
    await assertPostableAccounts(tx, input.companyId, prepared.lines.map((line) => line.accountId));
    const linked = await linkJournalParties(tx, input.companyId, prepared.lines);
    await tx.journalLine.deleteMany({ where: { journalEntryId: entry.id } });
    await tx.journalLine.createMany({ data: lineCreateData(input.companyId, entry.id, linked) });
    const saved = await tx.journalEntry.update({
      where: { id: entry.id },
      data: {
        status: 'SAVED',
        entryDate,
        idempotencyKey: key,
        savedAt: entry.savedAt ?? new Date(),
        createdById: entry.createdById ?? input.userId,
      },
      include: entryInclude,
    });
    if (entry.reversedFromId) {
      const original = await tx.journalEntry.findFirst({
        where: { id: entry.reversedFromId, companyId: input.companyId },
      });
      if (!original) throw new AccountingError('The original entry was not found.', 404);
      const reverseBlocked = original.reversedById === entry.id ? null : journalReverseBlockReason(original);
      if (reverseBlocked) throw new AccountingError(reverseBlocked, 409);
      await tx.journalEntry.update({
        where: { id: original.id },
        data: { reversedById: entry.id },
      });
    }
    return saved;
  });
}

export async function updateDraftLines(input: {
  companyId: string;
  id: string;
  entryDate?: string;
  lines: JournalLineInput[];
}) {
  const entry = await prisma.journalEntry.findFirst({
    where: { id: input.id, companyId: input.companyId },
  });
  if (!entry) throw new AccountingError('Journal entry not found.', 404);
  const blocked = journalEditBlockReason(entry);
  if (blocked) throw new AccountingError(blocked, 409);
  const prepared = prepareJournalLines(input.lines);
  if (!prepared.ok) throw new AccountingError(prepared.error);
  return prisma.$transaction(async (tx) => {
    await assertPostableAccounts(tx, input.companyId, prepared.lines.map((line) => line.accountId));
    const linked = await linkJournalParties(tx, input.companyId, prepared.lines);
    await tx.journalLine.deleteMany({ where: { journalEntryId: entry.id } });
    await tx.journalLine.createMany({ data: lineCreateData(input.companyId, entry.id, linked) });
    return tx.journalEntry.update({
      where: { id: entry.id },
      data: input.entryDate ? { entryDate: parseEntryDate(input.entryDate) } : {},
      include: entryInclude,
    });
  });
}

export async function deleteDraft(companyId: string, id: string, canViewSalaries = true) {
  await assertSalariesVisible(companyId, id, canViewSalaries);
  const entry = await prisma.journalEntry.findFirst({ where: { id, companyId } });
  if (!entry) throw new AccountingError('Journal entry not found.', 404);
  if (entry.status !== 'DRAFT') {
    throw new AccountingError('A saved entry cannot be deleted. Reverse it.');
  }
  await prisma.journalEntry.delete({ where: { id: entry.id } });
}

async function cloneLinesAsDraft(input: {
  companyId: string;
  userId: string | null;
  sourceId: string;
  reverse: boolean;
}) {
  const source = await prisma.journalEntry.findFirst({
    where: { id: input.sourceId, companyId: input.companyId },
    include: { lines: { orderBy: { sortOrder: 'asc' } } },
  });
  if (!source) throw new AccountingError('Journal entry not found.', 404);
  if (source.status !== 'SAVED') throw new AccountingError('Save the entry before copying or reversing it.');
  const reverseBlocked = input.reverse ? journalReverseBlockReason(source) : null;
  if (reverseBlocked) throw new AccountingError(reverseBlocked, 409);
  if (input.reverse) {
    const pending = await prisma.journalEntry.findFirst({
      where: { companyId: input.companyId, reversedFromId: source.id, status: 'DRAFT' },
      include: entryInclude,
    });
    if (pending) return pending;
  }
  return prisma.$transaction(async (tx) => {
    const entryNumber = await allocateEntryNumber(tx, input.companyId);
    const created = await tx.journalEntry.create({
      data: {
        id: randomUUID(),
        companyId: input.companyId,
        entryNumber,
        entryDate: todayDateUtc(),
        status: 'DRAFT',
        createdById: input.userId,
        reversedFromId: input.reverse ? source.id : null,
      },
    });
    if (source.lines.length > 0) {
      await tx.journalLine.createMany({
        data: source.lines.map((line) => ({
          id: randomUUID(),
          companyId: input.companyId,
          journalEntryId: created.id,
          accountId: line.accountId,
          sortOrder: line.sortOrder,
          debit: input.reverse ? line.credit : line.debit,
          credit: input.reverse ? line.debit : line.credit,
          memo: line.memo,
          partyName: line.partyName,
          customerId: line.customerId,
          supplierId: line.supplierId,
          vatItem: line.vatItem,
          billable: line.billable,
          jobLabel: line.jobLabel,
        })),
      });
    }
    return tx.journalEntry.findUniqueOrThrow({ where: { id: created.id }, include: entryInclude });
  });
}

export async function copyJournal(companyId: string, userId: string | null, id: string, canViewSalaries = true) {
  await assertSalariesVisible(companyId, id, canViewSalaries);
  return cloneLinesAsDraft({ companyId, userId, sourceId: id, reverse: false });
}

export async function reverseJournal(companyId: string, userId: string | null, id: string, canViewSalaries = true) {
  await assertSalariesVisible(companyId, id, canViewSalaries);
  return cloneLinesAsDraft({ companyId, userId, sourceId: id, reverse: true });
}

export async function memoriseJournal(companyId: string, id: string, lines?: JournalLineInput[], canViewSalaries = true) {
  await assertSalariesVisible(companyId, id, canViewSalaries);
  const entry = await prisma.journalEntry.findFirst({
    where: { id, companyId },
    include: { lines: { orderBy: { sortOrder: 'asc' } } },
  });
  if (!entry) throw new AccountingError('Journal entry not found.', 404);
  const fromGrid = (lines ?? []).filter((line) => line.accountId?.trim());
  const stored = fromGrid.length > 0
    ? fromGrid.map((line) => ({
        accountId: line.accountId,
        debit: line.debit ?? '',
        credit: line.credit ?? '',
        memo: line.memo ?? null,
        partyName: line.partyName ?? null,
        customerId: line.customerId ?? null,
        supplierId: line.supplierId ?? null,
        vatItem: line.vatItem ?? null,
        billable: Boolean(line.billable),
        jobLabel: line.jobLabel ?? null,
      }))
    : entry.lines.map((line) => ({
        accountId: line.accountId,
        debit: line.debit.toString(),
        credit: line.credit.toString(),
        memo: line.memo,
        partyName: line.partyName,
        customerId: line.customerId,
        supplierId: line.supplierId,
        vatItem: line.vatItem,
        billable: line.billable,
        jobLabel: line.jobLabel,
      }));
  if (stored.length === 0) throw new AccountingError('Add lines before memorising this entry.');
  return prisma.journalTemplate.create({
    data: {
      id: randomUUID(),
      companyId,
      name: `Entry ${entry.entryNumber}`,
      lines: stored,
    },
  });
}

export async function listTemplates(companyId: string, canViewSalaries = true) {
  const mask = await loadSalaryMask(prisma, companyId, canViewSalaries);
  const rows = await prisma.journalTemplate.findMany({
    where: { companyId },
    orderBy: { createdAt: 'desc' },
    take: 30,
  });
  return rows.filter((row) => !touchesHiddenAccount(mask, templateLines(row.lines)));
}

function templateLines(value: Prisma.JsonValue): Array<{ accountId: string }> {
  return Array.isArray(value) ? value.flatMap((line) => (
    line && typeof line === 'object' && !Array.isArray(line) && typeof line.accountId === 'string' ? [{ accountId: line.accountId }] : []
  )) : [];
}

export async function draftFromTemplate(companyId: string, userId: string | null, templateId: string, canViewSalaries = true) {
  const template = await prisma.journalTemplate.findFirst({
    where: { id: templateId, companyId },
  });
  if (!template) throw new AccountingError('Memorised entry not found.', 404);
  const mask = await loadSalaryMask(prisma, companyId, canViewSalaries);
  if (touchesHiddenAccount(mask, templateLines(template.lines))) throw new AccountingError(SALARY_HIDDEN, 403);
  const lines = Array.isArray(template.lines) ? template.lines : [];
  return prisma.$transaction(async (tx) => {
    const entryNumber = await allocateEntryNumber(tx, companyId);
    const created = await tx.journalEntry.create({
      data: {
        id: randomUUID(),
        companyId,
        entryNumber,
        entryDate: todayDateUtc(),
        status: 'DRAFT',
        createdById: userId,
      },
    });
    const prepared = prepareJournalLines(lines as JournalLineInput[]);
    if (prepared.ok) {
      await assertPostableAccounts(tx, companyId, prepared.lines.map((line) => line.accountId));
      const linked = await linkJournalParties(tx, companyId, prepared.lines);
      await tx.journalLine.createMany({ data: lineCreateData(companyId, created.id, linked) });
    }
    return tx.journalEntry.findUniqueOrThrow({ where: { id: created.id }, include: entryInclude });
  });
}

export async function addAttachment(companyId: string, journalId: string, fileName: string) {
  const name = fileName.trim();
  if (!name) throw new AccountingError('Choose a file.');
  const entry = await prisma.journalEntry.findFirst({ where: { id: journalId, companyId }, select: { id: true } });
  if (!entry) throw new AccountingError('Journal entry not found.', 404);
  return prisma.journalAttachment.create({
    data: {
      id: randomUUID(),
      companyId,
      journalEntryId: entry.id,
      fileName: name.slice(0, 240),
    },
  });
}

export async function trialBalance(companyId: string, canViewSalaries = true) {
  const mask = await loadSalaryMask(prisma, companyId, canViewSalaries);
  const byAccount = await prisma.journalLine.groupBy({
    by: ['accountId'],
    where: { companyId, journalEntry: { status: 'SAVED' } },
    _sum: { debit: true, credit: true },
  });
  const totals = new Map<string, { accountId: string; _sum: { debit: Prisma.Decimal; credit: Prisma.Decimal } }>();
  for (const row of byAccount) {
    const accountId = mask?.parentOf.get(row.accountId) ?? row.accountId;
    const total = totals.get(accountId)?._sum;
    totals.set(accountId, {
      accountId,
      _sum: {
        debit: (total?.debit ?? new Prisma.Decimal(0)).add(row._sum.debit ?? 0),
        credit: (total?.credit ?? new Prisma.Decimal(0)).add(row._sum.credit ?? 0),
      },
    });
  }
  const grouped = [...totals.values()];
  const accounts = await prisma.ledgerAccount.findMany({
    where: { companyId, id: { in: grouped.map((row) => row.accountId) } },
    include: { accountType: { include: { statementGroup: true } } },
  });
  const paths = await loadAccountPathNames(prisma, companyId);
  const byId = new Map(accounts.map((account) => [account.id, account]));
  const rows = grouped.flatMap((row) => {
    const account = byId.get(row.accountId);
    if (!account) return [];
    const { debit, credit } = row._sum;
    const debitFils = debit.mul(100).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toNumber();
    const creditFils = credit.mul(100).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toNumber();
    const net = debitFils - creditFils;
    if (net === 0) return [];
    return [{
      accountId: account.id,
      name: paths.get(account.id) ?? account.name,
      statementGroupName: account.accountType.statementGroup.name,
      typeName: account.accountType.name,
      debitFils: net > 0 ? net : 0,
      creditFils: net < 0 ? -net : 0,
    }];
  }).sort((a, b) => a.name.localeCompare(b.name));
  const debitFils = rows.reduce((sum, row) => sum + row.debitFils, 0);
  const creditFils = rows.reduce((sum, row) => sum + row.creditFils, 0);
  return { rows, debitFils, creditFils };
}
