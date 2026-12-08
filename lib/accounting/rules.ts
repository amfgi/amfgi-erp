import type { AccountNormalSide, FinancialStatementSection } from '@prisma/client';

export function oppositeSide(side: AccountNormalSide): AccountNormalSide {
  return side === 'DEBIT' ? 'CREDIT' : 'DEBIT';
}

export function isContraType(normalSide: AccountNormalSide, increaseSide: AccountNormalSide): boolean {
  return increaseSide !== normalSide;
}

export function contraExplanation(groupName: string, normalSide: AccountNormalSide, increaseSide: AccountNormalSide): string | null {
  if (!isContraType(normalSide, increaseSide)) return null;
  const label = groupName.trim() || 'statement group';
  const normal = normalSide === 'DEBIT' ? 'Debit' : 'Credit';
  const actual = increaseSide === 'DEBIT' ? 'Debit' : 'Credit';
  return `This is a contra ${label.toLowerCase()} account. A normal ${label.toLowerCase()} increases on ${normal}. This type increases on ${actual}.`;
}

export type MoneyParse = { ok: true; fils: number } | { ok: false; error: string };

/** Positive money with at most 2 decimal places. Blank is zero. Negatives are rejected. */
export function parseMoney(input: unknown): MoneyParse {
  if (input == null) return { ok: true, fils: 0 };
  const raw = typeof input === 'number' ? String(input) : String(input).trim();
  if (raw === '') return { ok: true, fils: 0 };
  if (raw.startsWith('-')) {
    return { ok: false, error: 'Amounts cannot be negative. Enter the other column instead.' };
  }
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
    return { ok: false, error: 'Use a number with up to 2 decimal places.' };
  }
  const [whole, frac = ''] = raw.split('.');
  const fils = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  if (!Number.isSafeInteger(fils)) return { ok: false, error: 'Amount is too large.' };
  return { ok: true, fils };
}

export function filsToDecimalString(fils: number): string {
  const sign = fils < 0 ? '-' : '';
  const abs = Math.abs(fils);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${sign}${whole}.${frac}`;
}

export function formatMoney(fils: number): string {
  const negative = fils < 0;
  const abs = Math.abs(fils);
  const whole = Math.floor(abs / 100).toLocaleString('en-AE');
  const frac = String(abs % 100).padStart(2, '0');
  return `${negative ? '-' : ''}${whole}.${frac}`;
}

export const CHART_GROUPS = [
  { key: 'asset', name: 'Asset', normalSide: 'DEBIT', reportsOn: 'BALANCE_SHEET', sortOrder: 10 },
  { key: 'liability', name: 'Liability', normalSide: 'CREDIT', reportsOn: 'BALANCE_SHEET', sortOrder: 20 },
  { key: 'equity', name: 'Equity', normalSide: 'CREDIT', reportsOn: 'BALANCE_SHEET', sortOrder: 30 },
  { key: 'income', name: 'Income', normalSide: 'CREDIT', reportsOn: 'PROFIT_AND_LOSS', sortOrder: 40 },
  { key: 'cost_of_goods_sold', name: 'Cost of Goods Sold', normalSide: 'DEBIT', reportsOn: 'PROFIT_AND_LOSS', sortOrder: 50 },
  { key: 'expense', name: 'Expense', normalSide: 'DEBIT', reportsOn: 'PROFIT_AND_LOSS', sortOrder: 60 },
] as const;

export const CHART_TYPES = [
  { key: 'bank', name: 'Bank', groupKey: 'asset', increaseSide: 'DEBIT', sortOrder: 10 },
  { key: 'accounts_receivable', name: 'Accounts Receivable', groupKey: 'asset', increaseSide: 'DEBIT', sortOrder: 20 },
  { key: 'other_current_asset', name: 'Other Current Asset', groupKey: 'asset', increaseSide: 'DEBIT', sortOrder: 30 },
  { key: 'fixed_asset', name: 'Fixed Asset', groupKey: 'asset', increaseSide: 'DEBIT', sortOrder: 40 },
  { key: 'other_asset', name: 'Other Asset', groupKey: 'asset', increaseSide: 'DEBIT', sortOrder: 50 },
  { key: 'accounts_payable', name: 'Accounts Payable', groupKey: 'liability', increaseSide: 'CREDIT', sortOrder: 60 },
  { key: 'credit_card', name: 'Credit Card', groupKey: 'liability', increaseSide: 'CREDIT', sortOrder: 70 },
  { key: 'other_current_liability', name: 'Other Current Liability', groupKey: 'liability', increaseSide: 'CREDIT', sortOrder: 80 },
  { key: 'long_term_liability', name: 'Long Term Liability', groupKey: 'liability', increaseSide: 'CREDIT', sortOrder: 90 },
  { key: 'loan', name: 'Loan', groupKey: 'liability', increaseSide: 'CREDIT', sortOrder: 100 },
  { key: 'equity', name: 'Equity', groupKey: 'equity', increaseSide: 'CREDIT', sortOrder: 110 },
  { key: 'income', name: 'Income', groupKey: 'income', increaseSide: 'CREDIT', sortOrder: 120 },
  { key: 'other_income', name: 'Other Income', groupKey: 'income', increaseSide: 'CREDIT', sortOrder: 130 },
  { key: 'cost_of_goods_sold', name: 'Cost of Goods Sold', groupKey: 'cost_of_goods_sold', increaseSide: 'DEBIT', sortOrder: 140 },
  { key: 'expense', name: 'Expense', groupKey: 'expense', increaseSide: 'DEBIT', sortOrder: 150 },
  { key: 'other_expense', name: 'Other Expense', groupKey: 'expense', increaseSide: 'DEBIT', sortOrder: 160 },
] as const;

export const CHART_ACCOUNTS = [
  { key: 'accounts_receivable', name: 'Accounts Receivable', typeKey: 'accounts_receivable', protected: true },
  { key: 'bank', name: 'Bank', typeKey: 'bank', protected: true },
  { key: 'inventory', name: 'Inventory', typeKey: 'other_current_asset', protected: true },
  { key: 'petty_cash', name: 'Petty cash', typeKey: 'other_current_asset', protected: false },
  { key: 'goods_billed_not_received', name: 'Goods billed not received', typeKey: 'other_current_asset', protected: true },
  { key: 'accounts_payable', name: 'Accounts Payable', typeKey: 'accounts_payable', protected: true },
  { key: 'vat', name: 'VAT', typeKey: 'other_current_liability', protected: true },
  { key: 'goods_received_not_billed', name: 'Goods received not billed', typeKey: 'other_current_liability', protected: true },
  { key: 'cheques_payable', name: 'Cheques payable', typeKey: 'other_current_liability', protected: true },
  { key: 'cheques_receivable', name: 'Cheques receivable', typeKey: 'other_current_asset', protected: true },
  { key: 'owners_capital', name: "Owner's capital", typeKey: 'equity', protected: false },
  { key: 'sales', name: 'Sales', typeKey: 'income', protected: true },
  { key: 'cost_of_goods_sold', name: 'Cost of Goods Sold', typeKey: 'cost_of_goods_sold', protected: true },
  { key: 'salaries', name: 'Salaries', typeKey: 'expense', protected: false },
] as const;

export type ChartGroupKey = (typeof CHART_GROUPS)[number]['key'];
export type ChartTypeKey = (typeof CHART_TYPES)[number]['key'];
export type ChartAccountKey = (typeof CHART_ACCOUNTS)[number]['key'];

export const POSTING_TYPE_KEYS = ['bank', 'accounts_receivable', 'other_current_asset', 'accounts_payable', 'other_current_liability', 'income'] as const satisfies readonly ChartTypeKey[];

export const PROTECTED_ACCOUNT_KEYS = CHART_ACCOUNTS.filter((row) => row.protected).map((row) => row.key);

const BLOCKED_CASH_ACCOUNT_KEYS = new Set<ChartAccountKey>([
  'inventory',
  'vat',
  'accounts_payable',
  'accounts_receivable',
  'cheques_payable',
  'cheques_receivable',
  'goods_billed_not_received',
  'goods_received_not_billed',
]);

export function isPostingTypeKey(key: string | null | undefined): key is (typeof POSTING_TYPE_KEYS)[number] {
  return POSTING_TYPE_KEYS.some((row) => row === key);
}

export function isProtectedAccountKey(key: string | null | undefined): key is ChartAccountKey {
  return PROTECTED_ACCOUNT_KEYS.some((row) => row === key);
}

export function isCostOfGoodsStructureKey(key: string | null | undefined): boolean {
  return key === 'cost_of_goods_sold';
}

export function chartAccountName(key: ChartAccountKey): string {
  return CHART_ACCOUNTS.find((row) => row.key === key)?.name ?? key;
}

export type PostingSideFacts = {
  isActive: boolean;
  isRoot: boolean;
  increaseSide: AccountNormalSide;
  reportsOn: FinancialStatementSection;
  normalSide: AccountNormalSide;
};

export function salesPostingProblem(found: PostingSideFacts | null): string | null {
  if (!found) return 'The Sales account is missing on the chart. Add it before converting this invoice.';
  if (!found.isActive) return 'The Sales account is inactive. Activate it before converting this invoice.';
  if (found.increaseSide !== 'CREDIT' || found.reportsOn !== 'PROFIT_AND_LOSS' || found.normalSide !== 'CREDIT') {
    return 'Sales has to increase on credit on the profit and loss.';
  }
  return null;
}

export function vatPostingProblem(needed: boolean, found: PostingSideFacts | null): string | null {
  if (!needed) return null;
  if (!found) return 'The VAT account is missing on the chart. Add it before converting this invoice.';
  if (!found.isActive) return 'The VAT account is inactive. Activate it before converting this invoice.';
  if (found.increaseSide !== 'CREDIT' || found.reportsOn !== 'BALANCE_SHEET' || found.normalSide !== 'CREDIT') {
    return 'VAT has to increase on credit on the balance sheet.';
  }
  return null;
}

export function receivableControlProblem(found: PostingSideFacts | null): string | null {
  if (!found) return 'The Accounts Receivable account is missing on the chart. Add it before using a customer ledger.';
  if (!found.isActive) return 'The Accounts Receivable account is inactive.';
  if (!found.isRoot || found.increaseSide !== 'DEBIT' || found.reportsOn !== 'BALANCE_SHEET' || found.normalSide !== 'DEBIT') {
    return 'Accounts Receivable has to be the root account and increase on debit on the balance sheet.';
  }
  return null;
}

export function payableControlProblem(found: PostingSideFacts | null): string | null {
  if (!found) return 'The Accounts Payable account is missing on the chart. Add it before using a supplier ledger.';
  if (!found.isActive) return 'The Accounts Payable account is inactive.';
  if (!found.isRoot || found.increaseSide !== 'CREDIT' || found.reportsOn !== 'BALANCE_SHEET' || found.normalSide !== 'CREDIT') {
    return 'Accounts Payable has to be the root account and increase on credit on the balance sheet.';
  }
  return null;
}

export type CashAccountFacts = {
  isActive: boolean;
  childCount: number;
  typeKey: string | null;
  accountKey: string | null;
  reportsOn: FinancialStatementSection;
  normalSide: AccountNormalSide;
  increaseSide: AccountNormalSide;
};

export function cashAccountProblem(facts: CashAccountFacts, accountName: string): string | null {
  if (!facts.isActive) return 'Choose the account the money leaves.';
  if (facts.childCount > 0) return `${accountName} has subaccounts. Post to a subaccount.`;
  if (facts.reportsOn !== 'BALANCE_SHEET' || facts.normalSide !== 'DEBIT' || facts.increaseSide !== 'DEBIT') {
    return 'Cash comes from an asset account.';
  }
  if (facts.accountKey === 'accounts_receivable' || facts.typeKey === 'accounts_receivable') {
    return 'Accounts Receivable is what customers owe. Pay from petty cash or a bank account.';
  }
  if (facts.typeKey !== 'bank' && facts.typeKey !== 'other_current_asset') {
    return 'Pay from petty cash or a bank account.';
  }
  if (facts.accountKey && BLOCKED_CASH_ACCOUNT_KEYS.has(facts.accountKey as ChartAccountKey)) {
    return `${accountName} cannot be the account the money leaves.`;
  }
  return null;
}

export function chequeBankProblem(facts: CashAccountFacts, accountName: string): string | null {
  if (!facts.isActive) return 'Choose a bank account.';
  if (facts.childCount > 0) return `${accountName} has subaccounts. Post to a subaccount.`;
  if (facts.typeKey !== 'bank') return 'Choose a bank account.';
  return null;
}

export type SeedGroupRow = { id: string; name: string; systemKey: string | null };
export type SeedTypeRow = { id: string; name: string; systemKey: string | null; statementGroupId: string };
export type SeedAccountRow = {
  id: string;
  name: string;
  systemKey: string | null;
  parentId: string | null;
  accountTypeId: string;
  customerId: string | null;
  supplierId: string | null;
  isActive: boolean;
};

export type SeedAction =
  | { kind: 'attach-group'; id: string; systemKey: ChartGroupKey }
  | { kind: 'insert-group'; systemKey: ChartGroupKey; name: string; normalSide: AccountNormalSide; reportsOn: FinancialStatementSection; sortOrder: number }
  | { kind: 'attach-type'; id: string; systemKey: ChartTypeKey }
  | { kind: 'insert-type'; systemKey: ChartTypeKey; name: string; groupKey: ChartGroupKey; increaseSide: AccountNormalSide; sortOrder: number }
  | { kind: 'attach-account'; id: string; systemKey: ChartAccountKey }
  | { kind: 'insert-account'; systemKey: ChartAccountKey; name: string; typeKey: ChartTypeKey };

function sameName(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

function isParty(row: SeedAccountRow): boolean {
  return Boolean(row.customerId || row.supplierId);
}

/** Decides which catalog keys to attach or insert. It never rewrites a row that already has a key. */
export function planChartSeed(input: {
  groups: SeedGroupRow[];
  types: SeedTypeRow[];
  accounts: SeedAccountRow[];
  scope: 'all' | 'protected';
}): SeedAction[] {
  const actions: SeedAction[] = [];
  const claimedGroups = new Set<string>();
  const claimedTypes = new Set<string>();
  const claimedAccounts = new Set<string>();
  const insertedGroupNames: string[] = [];
  const insertedTypeNames: string[] = [];
  const plannedTypeKey = new Map<string, ChartTypeKey>();

  const groups = input.scope === 'protected'
    ? CHART_GROUPS.filter((row) => CHART_TYPES.some((type) => type.groupKey === row.key && isPostingTypeKey(type.key)) || row.key === 'cost_of_goods_sold')
    : CHART_GROUPS;
  const types = input.scope === 'protected'
    ? CHART_TYPES.filter((row) => isPostingTypeKey(row.key) || row.key === 'cost_of_goods_sold')
    : CHART_TYPES;
  const accounts = input.scope === 'protected'
    ? CHART_ACCOUNTS.filter((row) => row.protected)
    : CHART_ACCOUNTS;

  for (const group of groups) {
    const keyed = input.groups.find((row) => row.systemKey === group.key);
    if (keyed) {
      claimedGroups.add(keyed.id);
      continue;
    }
    const byName = input.groups.find((row) => sameName(row.name, group.name) && !row.systemKey && !claimedGroups.has(row.id));
    const typeNames = CHART_TYPES.filter((row) => row.groupKey === group.key).map((row) => row.name);
    const namedType = input.types.find((row) => typeNames.some((name) => sameName(row.name, name)));
    const groupFromType = namedType ? input.groups.find((row) => row.id === namedType.statementGroupId) : undefined;
    const accountNames = CHART_ACCOUNTS.filter((row) => CHART_TYPES.find((type) => type.key === row.typeKey)?.groupKey === group.key);
    const namedAccount = input.accounts.find((row) => !isParty(row) && accountNames.some((account) => sameName(row.name, account.name)));
    const typeOfAccount = namedAccount ? input.types.find((row) => row.id === namedAccount.accountTypeId) : undefined;
    const groupFromAccount = typeOfAccount ? input.groups.find((row) => row.id === typeOfAccount.statementGroupId) : undefined;
    const candidate = [byName, groupFromType, groupFromAccount].find((row) => row && !row.systemKey && !claimedGroups.has(row.id));
    if (candidate) {
      claimedGroups.add(candidate.id);
      actions.push({ kind: 'attach-group', id: candidate.id, systemKey: group.key });
      continue;
    }
    const nameUsed = input.groups.some((row) => sameName(row.name, group.name)) || insertedGroupNames.some((name) => sameName(name, group.name));
    if (nameUsed) continue;
    insertedGroupNames.push(group.name);
    actions.push({
      kind: 'insert-group',
      systemKey: group.key,
      name: group.name,
      normalSide: group.normalSide,
      reportsOn: group.reportsOn,
      sortOrder: group.sortOrder,
    });
  }

  for (const type of types) {
    const keyed = input.types.find((row) => row.systemKey === type.key);
    if (keyed) {
      claimedTypes.add(keyed.id);
      plannedTypeKey.set(keyed.id, type.key);
      continue;
    }
    const byName = input.types.find((row) => sameName(row.name, type.name) && !row.systemKey && !claimedTypes.has(row.id));
    const related = CHART_ACCOUNTS.filter((row) => row.typeKey === type.key);
    const namedAccount = input.accounts.find((row) => !isParty(row) && related.some((account) => sameName(row.name, account.name)));
    const fromAccount = namedAccount ? input.types.find((row) => row.id === namedAccount.accountTypeId) : undefined;
    const candidate = [byName, fromAccount].find((row) => row && !row.systemKey && !claimedTypes.has(row.id));
    if (candidate) {
      claimedTypes.add(candidate.id);
      plannedTypeKey.set(candidate.id, type.key);
      actions.push({ kind: 'attach-type', id: candidate.id, systemKey: type.key });
      continue;
    }
    const nameUsed = input.types.some((row) => sameName(row.name, type.name)) || insertedTypeNames.some((name) => sameName(name, type.name));
    if (nameUsed) continue;
    insertedTypeNames.push(type.name);
    actions.push({
      kind: 'insert-type',
      systemKey: type.key,
      name: type.name,
      groupKey: type.groupKey,
      increaseSide: type.increaseSide,
      sortOrder: type.sortOrder,
    });
  }

  for (const account of accounts) {
    const keyed = input.accounts.find((row) => row.systemKey === account.key);
    if (keyed) {
      claimedAccounts.add(keyed.id);
      continue;
    }
    const roots = input.accounts.filter((row) => !row.parentId && sameName(row.name, account.name) && !isParty(row));
    const active = roots.find((row) => row.isActive && !row.systemKey && !claimedAccounts.has(row.id) && typeMatches(row, account.typeKey, input.types, plannedTypeKey));
    const inactive = roots.find((row) => !row.isActive && !row.systemKey && !claimedAccounts.has(row.id));
    const candidate = active ?? inactive;
    if (candidate && account.key !== 'cheques_receivable') {
      claimedAccounts.add(candidate.id);
      actions.push({ kind: 'attach-account', id: candidate.id, systemKey: account.key });
      continue;
    }
    const rootNameTaken = input.accounts.some((row) => !row.parentId && sameName(row.name, account.name));
    if (rootNameTaken) continue;
    actions.push({ kind: 'insert-account', systemKey: account.key, name: account.name, typeKey: account.typeKey });
  }

  return actions;
}

function typeMatches(account: SeedAccountRow, typeKey: ChartTypeKey, types: SeedTypeRow[], planned: Map<string, ChartTypeKey>): boolean {
  const type = types.find((row) => row.id === account.accountTypeId);
  if (!type) return false;
  if (type.systemKey === typeKey || planned.get(type.id) === typeKey) return true;
  const catalog = CHART_TYPES.find((row) => row.key === typeKey);
  return Boolean(catalog && sameName(type.name, catalog.name));
}

export type MaterialLedgerSide = 'income' | 'cost';

export type MaterialParentSnapshot = {
  id: string;
  name: string;
  companyId: string;
  isActive: boolean;
  accountTypeId: string;
  increaseSide: AccountNormalSide;
  reportsOn: FinancialStatementSection;
  normalSide: AccountNormalSide;
};

export type MaterialLedgerAccountSnapshot = {
  id: string;
  name: string;
  companyId: string;
  parentId: string | null;
  isActive: boolean;
  systemKey: string | null;
  customerId: string | null;
  supplierId: string | null;
  childCount: number;
  accountTypeId: string;
  increaseSide: AccountNormalSide;
  reportsOn: FinancialStatementSection;
  normalSide: AccountNormalSide;
};

export type MaterialLinkSnapshot = {
  id: string;
  name: string;
  incomeAccountId: string | null;
  cogsAccountId: string | null;
};

export type MaterialLeafAction =
  | { kind: 'link'; materialId: string; side: MaterialLedgerSide; accountId: string }
  | { kind: 'insert'; materialId: string; side: MaterialLedgerSide; name: string; parentId: string; accountTypeId: string };

export const MATERIAL_LEDGER_BATCH = 50;

function namesMatch(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

function sideFits(side: MaterialLedgerSide, facts: { increaseSide: AccountNormalSide; reportsOn: FinancialStatementSection; normalSide: AccountNormalSide }): boolean {
  if (facts.reportsOn !== 'PROFIT_AND_LOSS') return false;
  if (side === 'income') return facts.increaseSide === 'CREDIT' && facts.normalSide === 'CREDIT';
  return facts.increaseSide === 'DEBIT' && facts.normalSide === 'DEBIT';
}

export function materialParentProblem(side: MaterialLedgerSide, parent: MaterialParentSnapshot | null): string | null {
  if (!parent) {
    return side === 'income'
      ? 'The income account is missing on the chart.'
      : 'The cost of goods account is missing on the chart.';
  }
  if (!parent.isActive) return `${parent.name} is inactive.`;
  if (!sideFits(side, parent)) {
    return side === 'income'
      ? `${parent.name} has to increase on credit on the profit and loss.`
      : `${parent.name} has to increase on debit on the profit and loss.`;
  }
  return null;
}

function descendantIds(parentId: string, accounts: Array<{ id: string; parentId: string | null }>): Set<string> {
  const children = new Map<string, string[]>();
  for (const account of accounts) {
    if (!account.parentId) continue;
    const list = children.get(account.parentId) ?? [];
    list.push(account.id);
    children.set(account.parentId, list);
  }
  const out = new Set<string>();
  const stack = [...(children.get(parentId) ?? [])];
  while (stack.length > 0) {
    const id = stack.pop();
    if (!id || out.has(id)) continue;
    out.add(id);
    for (const child of children.get(id) ?? []) stack.push(child);
  }
  return out;
}

function reachesParent(accountId: string, parentId: string, byId: Map<string, { id: string; parentId: string | null }>): boolean {
  const seen = new Set<string>();
  let current: string | null = accountId;
  while (current) {
    if (current === parentId) return accountId !== parentId;
    if (seen.has(current)) return false;
    seen.add(current);
    current = byId.get(current)?.parentId ?? null;
  }
  return false;
}

export function materialAccountProblem(
  side: MaterialLedgerSide,
  account: MaterialLedgerAccountSnapshot | null,
  parent: MaterialParentSnapshot | null,
  accounts: Array<{ id: string; parentId: string | null }>,
): string | null {
  const parentProblem = materialParentProblem(side, parent);
  if (!account) return parentProblem;
  if (parentProblem) return parentProblem;
  if (!parent) return parentProblem;
  if (account.companyId !== parent.companyId) return 'Choose an account from this company.';
  if (!account.isActive) return `${account.name} is inactive.`;
  if (account.customerId || account.supplierId) return `${account.name} belongs to a customer or supplier.`;
  if (account.childCount > 0 || account.id === parent.id) {
    return account.id === parent.id
      ? `${parent.name} is the total. Choose a subaccount.`
      : `${account.name} has subaccounts. Choose one of those.`;
  }
  const byId = new Map(accounts.map((row) => [row.id, row]));
  if (!reachesParent(account.id, parent.id, byId)) return `${account.name} is not under ${parent.name}.`;
  if (account.accountTypeId !== parent.accountTypeId) return `${account.name} has to use the same account type as ${parent.name}.`;
  if (!sideFits(side, account)) {
    return side === 'income'
      ? `${account.name} has to increase on credit on the profit and loss.`
      : `${account.name} has to increase on debit on the profit and loss.`;
  }
  return null;
}

export function materialChoiceConflict(incomeAccountId: string | null, cogsAccountId: string | null): string | null {
  if (incomeAccountId && cogsAccountId && incomeAccountId === cogsAccountId) {
    return 'Income and cost of goods have to be different accounts.';
  }
  return null;
}

function reusableLeaf(
  side: MaterialLedgerSide,
  account: MaterialLedgerAccountSnapshot,
  parent: MaterialParentSnapshot,
  owned: Set<string>,
): boolean {
  if (account.companyId !== parent.companyId || account.id === parent.id) return false;
  if (!account.isActive || account.systemKey || account.customerId || account.supplierId) return false;
  if (account.childCount > 0 || owned.has(account.id)) return false;
  if (account.accountTypeId !== parent.accountTypeId) return false;
  return sideFits(side, account);
}

/** Fills empty material links. A link that is already set is left alone. */
export function planMaterialLeaves(input: {
  materials: MaterialLinkSnapshot[];
  accounts: MaterialLedgerAccountSnapshot[];
  incomeParent: MaterialParentSnapshot | null;
  costParent: MaterialParentSnapshot | null;
  ownedAccountIds?: string[];
  priorityMaterialIds?: string[];
  limit?: number;
}): MaterialLeafAction[] {
  const limit = input.limit ?? MATERIAL_LEDGER_BATCH;
  const priority = new Set(input.priorityMaterialIds ?? []);
  const owned = new Set(input.ownedAccountIds ?? []);
  for (const material of input.materials) {
    if (material.incomeAccountId) owned.add(material.incomeAccountId);
    if (material.cogsAccountId) owned.add(material.cogsAccountId);
  }
  const claimed = new Map<string, Set<string>>();
  const ordered = [
    ...input.materials.filter((row) => priority.has(row.id)),
    ...input.materials.filter((row) => !priority.has(row.id)).sort((left, right) => left.id.localeCompare(right.id)),
  ];
  const actions: MaterialLeafAction[] = [];
  let batchCount = 0;

  for (const material of ordered) {
    const isPriority = priority.has(material.id);
    if (!isPriority && batchCount >= limit) continue;
    const next = planOneMaterial(material, input.accounts, input.incomeParent, input.costParent, owned, claimed);
    if (next.length === 0) continue;
    actions.push(...next);
    if (!isPriority) batchCount += 1;
  }
  return actions;
}

function planOneMaterial(
  material: MaterialLinkSnapshot,
  accounts: MaterialLedgerAccountSnapshot[],
  incomeParent: MaterialParentSnapshot | null,
  costParent: MaterialParentSnapshot | null,
  owned: Set<string>,
  claimed: Map<string, Set<string>>,
): MaterialLeafAction[] {
  const actions: MaterialLeafAction[] = [];
  for (const side of ['income', 'cost'] as const) {
    const current = side === 'income' ? material.incomeAccountId : material.cogsAccountId;
    if (current) continue;
    const parent = side === 'income' ? incomeParent : costParent;
    if (materialParentProblem(side, parent)) continue;
    if (!parent) continue;
    const tree = descendantIds(parent.id, accounts);
    const matches = accounts.filter((row) => tree.has(row.id) && namesMatch(row.name, material.name));
    const taken = claimed.get(parent.id);
    if (taken?.has(material.name.toLowerCase())) continue;
    if (matches.length === 0) {
      actions.push({
        kind: 'insert',
        materialId: material.id,
        side,
        name: material.name,
        parentId: parent.id,
        accountTypeId: parent.accountTypeId,
      });
      const names = claimed.get(parent.id) ?? new Set<string>();
      names.add(material.name.toLowerCase());
      claimed.set(parent.id, names);
      continue;
    }
    if (matches.length === 1 && reusableLeaf(side, matches[0], parent, owned)) {
      actions.push({ kind: 'link', materialId: material.id, side, accountId: matches[0].id });
      owned.add(matches[0].id);
      const names = claimed.get(parent.id) ?? new Set<string>();
      names.add(material.name.toLowerCase());
      claimed.set(parent.id, names);
    }
  }
  return actions;
}

