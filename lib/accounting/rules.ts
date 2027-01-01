import type { AccountNormalSide, FinancialStatementSection } from '@prisma/client';

import { isEmployeeChartKey } from '@/lib/accounting/employeeChart';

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
  { key: 'cost_of_goods_sold', name: 'Cost of sales', normalSide: 'DEBIT', reportsOn: 'PROFIT_AND_LOSS', sortOrder: 50 },
  { key: 'expense', name: 'Expense', normalSide: 'DEBIT', reportsOn: 'PROFIT_AND_LOSS', sortOrder: 60 },
] as const;

export const CHART_TYPES = [
  { key: 'bank', name: 'Bank', groupKey: 'asset', increaseSide: 'DEBIT', sortOrder: 10 },
  { key: 'current_assets', name: 'Current assets', groupKey: 'asset', increaseSide: 'DEBIT', sortOrder: 20 },
  { key: 'accounts_receivable', name: 'Accounts Receivable', groupKey: 'asset', increaseSide: 'DEBIT', sortOrder: 30 },
  { key: 'fixed_asset', name: 'Fixed assets', groupKey: 'asset', increaseSide: 'DEBIT', sortOrder: 40 },
  { key: 'other_asset', name: 'Non-current assets', groupKey: 'asset', increaseSide: 'DEBIT', sortOrder: 50 },
  { key: 'accounts_payable', name: 'Accounts payable (A/P)', groupKey: 'liability', increaseSide: 'CREDIT', sortOrder: 60 },
  { key: 'other_current_liability', name: 'Current liabilities', groupKey: 'liability', increaseSide: 'CREDIT', sortOrder: 70 },
  { key: 'long_term_liability', name: 'Non-current liabilities', groupKey: 'liability', increaseSide: 'CREDIT', sortOrder: 80 },
  { key: 'equity', name: "Owner's equity", groupKey: 'equity', increaseSide: 'CREDIT', sortOrder: 90 },
  { key: 'income', name: 'Income', groupKey: 'income', increaseSide: 'CREDIT', sortOrder: 100 },
  { key: 'other_income', name: 'Other income', groupKey: 'income', increaseSide: 'CREDIT', sortOrder: 110 },
  { key: 'cost_of_goods_sold', name: 'Cost of sales', groupKey: 'cost_of_goods_sold', increaseSide: 'DEBIT', sortOrder: 120 },
  { key: 'expense', name: 'Expenses', groupKey: 'expense', increaseSide: 'DEBIT', sortOrder: 130 },
] as const;

export const CHART_ACCOUNTS = [
  { key: 'bank', name: 'BANK', typeKey: 'bank', protected: true },
  { key: 'allowance_for_bad_debt', name: 'Allowance for bad debt', typeKey: 'current_assets', protected: false },
  { key: 'available_for_sale_assets_short_term', name: 'Available for sale assets (short-term)', typeKey: 'current_assets', protected: false },
  { key: 'inventory', name: 'Inventory', typeKey: 'current_assets', protected: true },
  { key: 'inventory_asset', name: 'Inventory Asset', typeKey: 'current_assets', protected: false },
  { key: 'prepaid_expenses', name: 'Prepaid expenses', typeKey: 'current_assets', protected: false },
  { key: 'uncategorised_asset', name: 'Uncategorised Asset', typeKey: 'current_assets', protected: false },
  { key: 'undeposited_funds', name: 'Undeposited Funds', typeKey: 'current_assets', protected: false },
  { key: 'goods_billed_not_received', name: 'Goods billed not received', typeKey: 'current_assets', protected: true },
  { key: 'cheques_receivable', name: 'Cheques receivable', typeKey: 'current_assets', protected: true },
  { key: 'accumulated_depreciation_ppe', name: 'Accumulated depreciation on property, plant and equipment', typeKey: 'fixed_asset', protected: false },
  { key: 'property_plant_and_equipment', name: 'Property, plant and equipment', typeKey: 'fixed_asset', protected: false },
  { key: 'assets_held_for_sale', name: 'Assets held for sale', typeKey: 'other_asset', protected: false },
  { key: 'deferred_tax_assets', name: 'Deferred tax assets', typeKey: 'other_asset', protected: false },
  { key: 'goodwill', name: 'Goodwill', typeKey: 'other_asset', protected: false },
  { key: 'intangibles', name: 'Intangibles', typeKey: 'other_asset', protected: false },
  { key: 'long_term_investments', name: 'Long-Term Investments', typeKey: 'other_asset', protected: false },
  { key: 'accounts_receivable', name: 'Accounts Receivable', typeKey: 'accounts_receivable', protected: true },
  { key: 'accounts_payable', name: 'Accounts Payable (A/P)', typeKey: 'accounts_payable', protected: true },
  { key: 'accrued_liabilities', name: 'Accrued liabilities', typeKey: 'other_current_liability', protected: false },
  { key: 'deferred_revenue', name: 'Deferred Revenue', typeKey: 'other_current_liability', protected: false },
  { key: 'dividends_payable', name: 'Dividends payable', typeKey: 'other_current_liability', protected: false },
  { key: 'income_tax_payable', name: 'Income tax payable', typeKey: 'other_current_liability', protected: false },
  { key: 'inventory_offset', name: 'Inventory Offset', typeKey: 'other_current_liability', protected: false },
  { key: 'payroll_clearing', name: 'Payroll Clearing', typeKey: 'other_current_liability', protected: false },
  { key: 'payroll_liabilities', name: 'Payroll liabilities', typeKey: 'other_current_liability', protected: false },
  { key: 'short_term_debt', name: 'Short-term debt', typeKey: 'other_current_liability', protected: false },
  { key: 'vat', name: 'VAT', typeKey: 'other_current_liability', protected: true },
  { key: 'goods_received_not_billed', name: 'Goods received not billed', typeKey: 'other_current_liability', protected: true },
  { key: 'cheques_payable', name: 'Cheques payable', typeKey: 'other_current_liability', protected: true },
  { key: 'accrued_holiday_payable', name: 'Accrued holiday payable', typeKey: 'long_term_liability', protected: false },
  { key: 'accrued_non_current_liabilities', name: 'Accrued non-current liabilities', typeKey: 'long_term_liability', protected: false },
  { key: 'liabilities_related_to_assets_held_for_sale', name: 'Liabilities related to assets held for sale', typeKey: 'long_term_liability', protected: false },
  { key: 'long_term_debt', name: 'Long-term debt', typeKey: 'long_term_liability', protected: false },
  { key: 'dividend_disbursed', name: 'Dividend disbursed', typeKey: 'equity', protected: false },
  { key: 'equity_in_earnings_of_subsidiaries', name: 'Equity in earnings of subsidiaries', typeKey: 'equity', protected: false },
  { key: 'opening_balance_equity', name: 'Opening Balance Equity', typeKey: 'equity', protected: true },
  { key: 'other_comprehensive_income', name: 'Other comprehensive income', typeKey: 'equity', protected: false },
  { key: 'retained_earnings', name: 'Retained Earnings', typeKey: 'equity', protected: false },
  { key: 'share_capital', name: 'Share capital', typeKey: 'equity', protected: false },
  { key: 'billable_expense_income', name: 'Billable Expense Income', typeKey: 'income', protected: false },
  { key: 'revenue_general', name: 'Revenue - General', typeKey: 'income', protected: false },
  { key: 'sales_retail', name: 'Sales - retail', typeKey: 'income', protected: false },
  { key: 'sales_wholesale', name: 'Sales - wholesale', typeKey: 'income', protected: false },
  { key: 'sales', name: 'Sales of Product Income', typeKey: 'income', protected: true },
  { key: 'services', name: 'Services', typeKey: 'income', protected: false },
  { key: 'uncategorised_income', name: 'Uncategorised Income', typeKey: 'income', protected: false },
  { key: 'cost_of_goods_sold', name: 'Cost of sales', typeKey: 'cost_of_goods_sold', protected: true },
  { key: 'inventory_adjustment', name: 'Inventory adjustment', typeKey: 'cost_of_goods_sold', protected: true },
  { key: 'freight_and_delivery_cos', name: 'Freight and delivery - COS', typeKey: 'cost_of_goods_sold', protected: false },
  { key: 'amortisation_expense', name: 'Amortisation expense', typeKey: 'expense', protected: false },
  { key: 'bad_debts', name: 'Bad debts', typeKey: 'expense', protected: false },
  { key: 'bank_charges', name: 'Bank charges', typeKey: 'expense', protected: false },
  { key: 'commissions_and_fees', name: 'Commissions and fees', typeKey: 'expense', protected: false },
  { key: 'dues_and_subscriptions', name: 'Dues and subscriptions', typeKey: 'expense', protected: false },
  { key: 'equipment_rental', name: 'Equipment rental', typeKey: 'expense', protected: false },
  { key: 'income_tax_expense', name: 'Income tax expense', typeKey: 'expense', protected: false },
  { key: 'insurance_disability', name: 'Insurance - Disability', typeKey: 'expense', protected: false },
  { key: 'insurance_general', name: 'Insurance - General', typeKey: 'expense', protected: false },
  { key: 'insurance_liability', name: 'Insurance - Liability', typeKey: 'expense', protected: false },
  { key: 'interest_expense', name: 'Interest expense', typeKey: 'expense', protected: false },
  { key: 'legal_and_professional_fees', name: 'Legal and professional fees', typeKey: 'expense', protected: false },
  { key: 'loss_on_discontinued_operations', name: 'Loss on discontinued operations, net of tax', typeKey: 'expense', protected: false },
  { key: 'management_compensation', name: 'Management compensation', typeKey: 'expense', protected: false },
  { key: 'meals_and_entertainment', name: 'Meals and entertainment', typeKey: 'expense', protected: false },
  { key: 'office_expenses', name: 'Office expenses', typeKey: 'expense', protected: false },
  { key: 'other_general_and_administrative_expenses', name: 'Other general and administrative expenses', typeKey: 'expense', protected: false },
  { key: 'other_selling_expenses', name: 'Other selling expenses', typeKey: 'expense', protected: false },
  { key: 'advertising_expenses', name: 'Other Types of Expenses-Advertising Expenses', typeKey: 'expense', protected: false },
  { key: 'payroll_expenses', name: 'Payroll Expenses', typeKey: 'expense', protected: false },
  { key: 'purchases', name: 'Purchases', typeKey: 'expense', protected: true },
  { key: 'rent_or_lease_payments', name: 'Rent or lease payments', typeKey: 'expense', protected: false },
  { key: 'repairs_and_maintenance', name: 'Repairs and Maintenance', typeKey: 'expense', protected: false },
  { key: 'shipping_and_delivery_expense', name: 'Shipping and delivery expense', typeKey: 'expense', protected: false },
  { key: 'stationery_and_printing', name: 'Stationery and printing', typeKey: 'expense', protected: false },
  { key: 'supplies', name: 'Supplies', typeKey: 'expense', protected: false },
  { key: 'travel_expenses_general_admin', name: 'Travel expenses - general and admin expenses', typeKey: 'expense', protected: false },
  { key: 'travel_expenses_selling', name: 'Travel expenses - selling expenses', typeKey: 'expense', protected: false },
  { key: 'uncategorised_expense', name: 'Uncategorised Expense', typeKey: 'expense', protected: false },
  { key: 'utilities', name: 'Utilities', typeKey: 'expense', protected: false },
  { key: 'wage_expenses', name: 'Wage expenses', typeKey: 'expense', protected: false },
  { key: 'dividend_income', name: 'Dividend income', typeKey: 'other_income', protected: false },
  { key: 'interest_income', name: 'Interest income', typeKey: 'other_income', protected: false },
  { key: 'loss_on_disposal_of_assets', name: 'Loss on disposal of assets', typeKey: 'other_income', protected: false },
  { key: 'other_operating_income', name: 'Other operating income (expenses)', typeKey: 'other_income', protected: false },
  { key: 'unrealised_loss_on_securities', name: 'Unrealised loss on securities, net of tax', typeKey: 'other_income', protected: false },
] as const;

/** Added under BANK when a company gets its first chart. An existing chart keeps its own petty cash. */
export const CHART_PETTY_CASH = { key: 'petty_cash', name: 'Petty Cash', typeKey: 'bank', parentKey: 'bank' } as const;

export type ChartGroupKey = (typeof CHART_GROUPS)[number]['key'];
export type ChartTypeKey = (typeof CHART_TYPES)[number]['key'];
export type ChartAccountKey = (typeof CHART_ACCOUNTS)[number]['key'];

export const POSTING_TYPE_KEYS = ['bank', 'accounts_receivable', 'accounts_payable', 'other_current_liability', 'income'] as const satisfies readonly ChartTypeKey[];

export const CHART_DEFAULTS_VERSION = 2;

const LEGACY_GROUP_NAMES: Partial<Record<ChartGroupKey, readonly string[]>> = {
  cost_of_goods_sold: ['Cost of Goods Sold'],
};

const LEGACY_TYPE_NAMES: Partial<Record<ChartTypeKey, readonly string[]>> = {
  bank: ['Cash and cash equivalents'],
  accounts_payable: ['Accounts Payable'],
  other_current_liability: ['Other Current Liability'],
  cost_of_goods_sold: ['Cost of Goods Sold'],
  fixed_asset: ['Fixed Asset'],
  other_asset: ['Other Asset'],
  long_term_liability: ['Long Term Liability'],
  equity: ['Equity'],
  expense: ['Expense'],
  other_income: ['Other Income'],
};

const LEGACY_ACCOUNT_NAMES: Partial<Record<ChartAccountKey, readonly string[]>> = {
  bank: ['Cash and cash equivalents'],
  accounts_payable: ['Accounts Payable'],
  sales: ['Sales'],
  cost_of_goods_sold: ['Cost of Goods Sold'],
};

const CURRENT_ASSET_ACCOUNT_KEYS = ['inventory', 'goods_billed_not_received', 'cheques_receivable'] as const satisfies readonly ChartAccountKey[];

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

const MATERIAL_CHOICE_BLOCKED_KEYS = new Set<string>([
  'inventory',
  'vat',
  'bank',
  'goods_billed_not_received',
  'goods_received_not_billed',
  'inventory_adjustment',
]);

/** Current assets that hold something other than stock. */
const INVENTORY_CHOICE_BLOCKED_KEYS = new Set<string>([
  'allowance_for_bad_debt',
  'prepaid_expenses',
  'undeposited_funds',
  'goods_billed_not_received',
  'cheques_receivable',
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

/** Sales of Product Income, Cost of sales and Inventory stay postable. They cannot grow subaccounts. */
export function sharedPostingParentProblem(parent: { name: string; systemKey: string | null } | null): string | null {
  if (!parent) return null;
  if (parent.systemKey === 'inventory') {
    return `${parent.name} cannot have subaccounts, because stock is posted to it directly. Add the account without a parent.`;
  }
  if (parent.systemKey !== 'sales' && parent.systemKey !== 'cost_of_goods_sold') return null;
  return `${parent.name} is the total. Post to it directly.`;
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
  if (!found) return 'The Sales of Product Income account is missing on the chart. Add it before converting this invoice.';
  if (!found.isActive) return 'The Sales of Product Income account is inactive. Activate it before converting this invoice.';
  if (found.increaseSide !== 'CREDIT' || found.reportsOn !== 'PROFIT_AND_LOSS' || found.normalSide !== 'CREDIT') {
    return 'Sales of Product Income has to increase on credit on the profit and loss.';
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
  if (!found) return 'The Accounts Payable (A/P) account is missing on the chart. Add it before using a supplier ledger.';
  if (!found.isActive) return 'The Accounts Payable (A/P) account is inactive.';
  if (!found.isRoot || found.increaseSide !== 'CREDIT' || found.reportsOn !== 'BALANCE_SHEET' || found.normalSide !== 'CREDIT') {
    return 'Accounts Payable (A/P) has to be the root account and increase on credit on the balance sheet.';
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
  pettyCash: boolean;
};

/** Cash is only petty cash. Money that moves through a bank account is a deposit or a cheque. */
export function cashAccountProblem(facts: CashAccountFacts, accountName: string): string | null {
  if (!facts.isActive) return 'Choose the account the money leaves.';
  if (facts.childCount > 0) return `${accountName} has subaccounts. Post to a subaccount.`;
  if (facts.reportsOn !== 'BALANCE_SHEET' || facts.normalSide !== 'DEBIT' || facts.increaseSide !== 'DEBIT') {
    return 'Cash comes from an asset account.';
  }
  if (facts.accountKey === 'accounts_receivable' || facts.typeKey === 'accounts_receivable') {
    return 'Accounts Receivable is what customers owe. Choose petty cash.';
  }
  if (facts.accountKey && BLOCKED_CASH_ACCOUNT_KEYS.has(facts.accountKey as ChartAccountKey)) {
    return `${accountName} cannot be the account the money leaves.`;
  }
  if (facts.typeKey !== 'bank' || !facts.pettyCash) return 'Choose petty cash.';
  return null;
}

export function chequeBankProblem(facts: CashAccountFacts, accountName: string): string | null {
  if (!facts.isActive) return 'Choose a bank account.';
  if (facts.childCount > 0) return `${accountName} has subaccounts. Post to a subaccount.`;
  if (facts.typeKey !== 'bank') return 'Choose a bank account.';
  if (facts.pettyCash) return `${accountName} is petty cash. Choose a bank account.`;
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
  | { kind: 'insert-account'; systemKey: ChartAccountKey; name: string; typeKey: ChartTypeKey }
  | { kind: 'insert-petty-cash'; systemKey: 'petty_cash'; name: string; typeKey: ChartTypeKey; parentKey: ChartAccountKey };

function sameName(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

function catalogLabels(name: string, legacy?: readonly string[]): string[] {
  return legacy ? [name, ...legacy] : [name];
}

function matchesLabel(value: string, labels: readonly string[]): boolean {
  return labels.some((label) => sameName(value, label));
}

function groupLabels(group: (typeof CHART_GROUPS)[number]): string[] {
  return catalogLabels(group.name, LEGACY_GROUP_NAMES[group.key]);
}

function typeLabels(type: (typeof CHART_TYPES)[number]): string[] {
  return catalogLabels(type.name, LEGACY_TYPE_NAMES[type.key]);
}

function accountLabels(account: (typeof CHART_ACCOUNTS)[number]): string[] {
  return catalogLabels(account.name, LEGACY_ACCOUNT_NAMES[account.key]);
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
    ? CHART_GROUPS.filter((row) => CHART_TYPES.some((type) => type.groupKey === row.key && isPostingTypeKey(type.key)) || row.key === 'cost_of_goods_sold' || row.key === 'expense' || row.key === 'equity')
    : CHART_GROUPS;
  const types = input.scope === 'protected'
    ? CHART_TYPES.filter((row) => isPostingTypeKey(row.key) || row.key === 'cost_of_goods_sold' || row.key === 'expense' || row.key === 'current_assets' || row.key === 'equity')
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
    const labels = groupLabels(group);
    const byName = input.groups.find((row) => matchesLabel(row.name, labels) && !row.systemKey && !claimedGroups.has(row.id));
    const typeNames = CHART_TYPES.filter((row) => row.groupKey === group.key).flatMap((row) => typeLabels(row));
    const namedType = input.types.find((row) => typeNames.some((name) => sameName(row.name, name)));
    const groupFromType = namedType ? input.groups.find((row) => row.id === namedType.statementGroupId) : undefined;
    const accountNames = CHART_ACCOUNTS
      .filter((row) => CHART_TYPES.find((type) => type.key === row.typeKey)?.groupKey === group.key)
      .flatMap((row) => accountLabels(row));
    const namedAccount = input.accounts.find((row) => !isParty(row) && accountNames.some((name) => sameName(row.name, name)));
    const typeOfAccount = namedAccount ? input.types.find((row) => row.id === namedAccount.accountTypeId) : undefined;
    const groupFromAccount = typeOfAccount ? input.groups.find((row) => row.id === typeOfAccount.statementGroupId) : undefined;
    const candidate = [byName, groupFromType, groupFromAccount].find((row) => row && !row.systemKey && !claimedGroups.has(row.id));
    if (candidate) {
      claimedGroups.add(candidate.id);
      actions.push({ kind: 'attach-group', id: candidate.id, systemKey: group.key });
      continue;
    }
    const nameUsed = input.groups.some((row) => matchesLabel(row.name, labels)) || insertedGroupNames.some((name) => matchesLabel(name, labels));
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
    const labels = typeLabels(type);
    const byName = input.types.find((row) => matchesLabel(row.name, labels) && !row.systemKey && !claimedTypes.has(row.id));
    const related = type.key === 'current_assets'
      ? []
      : CHART_ACCOUNTS.filter((row) => row.typeKey === type.key);
    const namedAccount = input.accounts.find((row) => !isParty(row) && related.some((account) => matchesLabel(row.name, accountLabels(account))));
    const fromAccount = namedAccount ? input.types.find((row) => row.id === namedAccount.accountTypeId) : undefined;
    const candidate = [byName, fromAccount].find((row) => row && !row.systemKey && !claimedTypes.has(row.id));
    if (candidate) {
      claimedTypes.add(candidate.id);
      plannedTypeKey.set(candidate.id, type.key);
      actions.push({ kind: 'attach-type', id: candidate.id, systemKey: type.key });
      continue;
    }
    const nameUsed = input.types.some((row) => matchesLabel(row.name, labels)) || insertedTypeNames.some((name) => matchesLabel(name, labels));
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
    const labels = accountLabels(account);
    const roots = input.accounts.filter((row) => !row.parentId && matchesLabel(row.name, labels) && !isParty(row));
    const active = roots.find((row) => row.isActive && !row.systemKey && !claimedAccounts.has(row.id) && (typeMatches(row, account.typeKey, input.types, plannedTypeKey) || matchesLabel(row.name, labels)));
    const inactive = roots.find((row) => !row.isActive && !row.systemKey && !claimedAccounts.has(row.id));
    const candidate = active ?? inactive;
    if (candidate && account.key !== 'cheques_receivable') {
      claimedAccounts.add(candidate.id);
      actions.push({ kind: 'attach-account', id: candidate.id, systemKey: account.key });
      continue;
    }
    const rootNameTaken = input.accounts.some((row) => !row.parentId && matchesLabel(row.name, labels));
    if (rootNameTaken) continue;
    actions.push({ kind: 'insert-account', systemKey: account.key, name: account.name, typeKey: account.typeKey });
  }

  if (input.scope === 'all' && input.accounts.length === 0) {
    actions.push({
      kind: 'insert-petty-cash',
      systemKey: CHART_PETTY_CASH.key,
      name: CHART_PETTY_CASH.name,
      typeKey: CHART_PETTY_CASH.typeKey,
      parentKey: CHART_PETTY_CASH.parentKey,
    });
  }

  return actions;
}

function typeMatches(account: SeedAccountRow, typeKey: ChartTypeKey, types: SeedTypeRow[], planned: Map<string, ChartTypeKey>): boolean {
  const type = types.find((row) => row.id === account.accountTypeId);
  if (!type) return false;
  if (type.systemKey === typeKey || planned.get(type.id) === typeKey) return true;
  const catalog = CHART_TYPES.find((row) => row.key === typeKey);
  return Boolean(catalog && matchesLabel(type.name, typeLabels(catalog)));
}

export type ChartBackfillAction =
  | { kind: 'rename-group'; id: string; name: string }
  | { kind: 'rename-type'; id: string; name: string }
  | { kind: 'rename-account'; id: string; name: string }
  | { kind: 'move-account-type'; id: string; accountTypeId: string };

/** Renames mapped system rows and moves the current-asset ledgers. It never deletes or reparents. */
export function planChartBackfill(input: {
  groups: SeedGroupRow[];
  types: SeedTypeRow[];
  accounts: Array<Pick<SeedAccountRow, 'id' | 'name' | 'systemKey' | 'accountTypeId'>>;
}): ChartBackfillAction[] {
  const actions: ChartBackfillAction[] = [];
  for (const catalog of CHART_GROUPS) {
    const row = input.groups.find((group) => group.systemKey === catalog.key);
    if (!row || row.name === catalog.name) continue;
    const taken = input.groups.some((group) => group.id !== row.id && sameName(group.name, catalog.name));
    if (!taken) actions.push({ kind: 'rename-group', id: row.id, name: catalog.name });
  }
  for (const catalog of CHART_TYPES) {
    const row = input.types.find((type) => type.systemKey === catalog.key);
    if (!row || row.name === catalog.name) continue;
    const taken = input.types.some((type) => type.id !== row.id && sameName(type.name, catalog.name));
    if (!taken) actions.push({ kind: 'rename-type', id: row.id, name: catalog.name });
  }
  for (const catalog of CHART_ACCOUNTS) {
    const row = input.accounts.find((account) => account.systemKey === catalog.key);
    if (!row || row.name === catalog.name) continue;
    const taken = input.accounts.some((account) => account.id !== row.id && sameName(account.name, catalog.name));
    if (!taken) actions.push({ kind: 'rename-account', id: row.id, name: catalog.name });
  }
  const currentAssets = input.types.find((type) => type.systemKey === 'current_assets');
  if (currentAssets) {
    for (const key of CURRENT_ASSET_ACCOUNT_KEYS) {
      const row = input.accounts.find((account) => account.systemKey === key);
      if (row && row.accountTypeId !== currentAssets.id) {
        actions.push({ kind: 'move-account-type', id: row.id, accountTypeId: currentAssets.id });
      }
    }
  }
  return actions;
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
  employeeId?: string | null;
  childCount: number;
  accountTypeId: string;
  increaseSide: AccountNormalSide;
  reportsOn: FinancialStatementSection;
  normalSide: AccountNormalSide;
  typeKey?: string | null;
  pettyCash?: boolean;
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

/** Only an active current-asset account can hold stock. */
export function materialInventoryAccountProblem(
  account: MaterialLedgerAccountSnapshot | null,
  inventory: MaterialParentSnapshot | null,
): string | null {
  if (!account) return 'Choose an account from this company.';
  if (inventory && account.companyId !== inventory.companyId) return 'Choose an account from this company.';
  if (!account.isActive) return `${account.name} is inactive.`;
  if (account.customerId || account.supplierId) return `${account.name} belongs to a customer or supplier.`;
  if (account.employeeId || isEmployeeChartKey(account.systemKey)) return `${account.name} is for employee salaries and advances.`;
  if (account.childCount > 0) return `${account.name} has subaccounts. Choose one of those.`;
  if (account.pettyCash || (account.systemKey && INVENTORY_CHOICE_BLOCKED_KEYS.has(account.systemKey))) {
    return `${account.name} cannot hold stock.`;
  }
  const currentAsset = account.typeKey === 'current_assets' || account.accountTypeId === inventory?.accountTypeId;
  if (!currentAsset || account.reportsOn !== 'BALANCE_SHEET' || account.increaseSide !== 'DEBIT' || account.normalSide !== 'DEBIT') {
    return `${account.name} has to be a current asset account.`;
  }
  return null;
}

export function materialAccountProblem(
  side: MaterialLedgerSide,
  account: MaterialLedgerAccountSnapshot | null,
  parent: MaterialParentSnapshot | null,
  _accounts: Array<{ id: string; parentId: string | null }>,
): string | null {
  if (!account) return 'Choose an account from this company.';
  if (parent && account.companyId !== parent.companyId) return 'Choose an account from this company.';
  if (!account.isActive) return `${account.name} is inactive.`;
  if (account.customerId || account.supplierId) return `${account.name} belongs to a customer or supplier.`;
  if (account.employeeId || isEmployeeChartKey(account.systemKey)) return `${account.name} is for employee salaries and advances.`;
  if (account.childCount > 0) return `${account.name} has subaccounts. Choose one of those.`;
  if (account.systemKey && MATERIAL_CHOICE_BLOCKED_KEYS.has(account.systemKey)) {
    return `${account.name} cannot be used for a material.`;
  }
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
  if (!account.isActive || account.systemKey || account.customerId || account.supplierId || account.employeeId) return false;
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

