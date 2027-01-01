jest.mock('@/lib/db/prisma', () => ({ prisma: {} }));

import { Prisma } from '@prisma/client';

import {
  employeePayGroup,
  planEmployeeLedgers,
  type EmployeeLedgerAction,
  type PlanAccount,
  type PlanEmployee,
} from '@/lib/accounting/employeeChart';
import { maskLines, maskedPaths, salaryMaskFrom, touchesHiddenAccount } from '@/lib/accounting/salaryPrivacy';
import { readAdvanceBody, readMonthlyRecovery } from '@/lib/hr/employeeAdvanceInput';
import {
  fineLeftovers,
  planAdvanceRecovery,
  salaryEntryDate,
  salaryJournalLines,
  salaryMonthProblem,
  splitGross,
  suggestedPayFils,
} from '@/lib/hr/payroll/salaryPosting';

const parentIds = { OFFICE_SALARY: 'office', LABOUR_SALARY: 'labour', OVERTIME: 'ot', PAYABLE: 'payable', ADVANCE: 'advance' };

const employee = (id: string, fullName: string, extra: Partial<PlanEmployee> = {}): PlanEmployee => ({
  id, fullName, employeeCode: id.toUpperCase(), exited: false, group: 'LABOUR', ...extra,
});
const account = (id: string, name: string, parentId: string, extra: Partial<PlanAccount> = {}): PlanAccount => ({
  id, name, parentId, systemKey: null, customerId: null, supplierId: null, employeeId: null, employeePurpose: null, childCount: 0, lineCount: 0, ...extra,
});
const created = (actions: EmployeeLedgerAction[]) => actions.flatMap((row) => (row.kind === 'create' ? [`${row.parentId}:${row.name}`] : []));
const plan = (employees: PlanEmployee[], accounts: PlanAccount[] = [], needs?: Map<string, Array<keyof typeof parentIds>>) =>
  planEmployeeLedgers({ employees, accounts, parentIds, needs });

describe('which accounts an employee gets', () => {
  it('puts office and hybrid staff in one group, labour and drivers in the other', () => {
    expect([employeePayGroup('OFFICE_STAFF'), employeePayGroup('HYBRID_STAFF')]).toEqual(['OFFICE', 'OFFICE']);
    expect([employeePayGroup('LABOUR_WORKER'), employeePayGroup('DRIVER')]).toEqual(['LABOUR', 'LABOUR']);
  });

  it('opens a salary and a payable account, and overtime and advance only when needed', () => {
    expect(created(plan([employee('e1', 'Ali'), employee('e2', 'Sara', { group: 'OFFICE' })])))
      .toEqual(['labour:Ali', 'payable:Ali', 'office:Sara', 'payable:Sara']);
    expect(created(plan([employee('e1', 'Ali')], [], new Map([['e1', ['OVERTIME', 'ADVANCE']]]))))
      .toEqual(['labour:Ali', 'ot:Ali', 'payable:Ali', 'advance:Ali']);
  });

  it('leaves out someone who left, unless an account is needed', () => {
    expect(plan([employee('e1', 'Ali', { exited: true })])).toEqual([]);
    expect(created(plan([employee('e1', 'Ali', { exited: true })], [], new Map([['e1', ['ADVANCE']]])))).toEqual(['advance:Ali']);
  });

  it('adds the code when two employees have the same name', () => {
    const owned = account('a1', 'Ali', 'payable', { employeeId: 'e1', employeePurpose: 'PAYABLE' });
    const actions = plan([employee('e1', 'Ali'), employee('e2', ' ali ')], [owned]);
    expect(actions).toContainEqual({ kind: 'rename', accountId: 'a1', name: 'Ali (E1)' });
    expect(created(actions)).toEqual(expect.arrayContaining(['payable:ali (E2)', 'labour:ali (E2)']));
  });

  it('takes over an account typed by hand only when it can only be that employee', () => {
    const typed = account('a1', 'ALI', 'payable', { lineCount: 3 });
    expect(plan([employee('e1', 'Ali')], [typed])).toEqual(expect.arrayContaining([
      { kind: 'link', accountId: 'a1', employeeId: 'e1', purpose: 'PAYABLE' },
      { kind: 'rename', accountId: 'a1', name: 'Ali' },
    ]));
    expect(plan([employee('e1', 'Ali'), employee('e2', 'Ali')], [typed]).some((row) => row.kind === 'link')).toBe(false);
  });

  it('never uses a name another account already has', () => {
    const rows = [account('a1', 'Ali', 'payable', { childCount: 1 }), account('a2', 'Ali (E1)', 'payable')];
    expect(created(plan([employee('e1', 'Ali')], rows))).toContain('payable:Ali (E1) 2');
  });

  it('drops the unused salary account after a type change and keeps a used one', () => {
    const old = { employeeId: 'e1', employeePurpose: 'LABOUR_SALARY' as const };
    const office = [employee('e1', 'Ali', { group: 'OFFICE' })];
    expect(plan(office, [account('a1', 'Ali', 'labour', old)])).toContainEqual({ kind: 'remove', accountId: 'a1' });
    const used = plan(office, [account('a1', 'Ali', 'labour', { ...old, lineCount: 1 })]);
    expect(used.some((row) => row.kind === 'remove')).toBe(false);
    expect(created(used)).toContain('office:Ali');
  });
});

describe('what a month posts', () => {
  const ids = { salaryAccountId: 's', overtimeAccountId: 'o', payableAccountId: 'p', advanceAccountId: 'a' };
  const total = (lines: ReturnType<typeof salaryJournalLines>, side: 'debit' | 'credit') =>
    lines.reduce((sum, line) => sum + Math.round(Number(line[side] ?? 0) * 100), 0);

  it('balances for each employee, with overtime and an advance', () => {
    const lines = salaryJournalLines('2027-01', [{ ...ids, salaryFils: 200000, overtimeFils: 35050, advanceFils: 50000 }]);
    expect(lines.map((line) => [line.accountId, line.debit ?? '', line.credit ?? ''])).toEqual([
      ['s', '2000.00', ''], ['o', '350.50', ''], ['p', '', '2350.50'], ['p', '500.00', ''], ['a', '', '500.00'],
    ]);
    expect(total(lines, 'debit')).toBe(total(lines, 'credit'));
  });

  it('keeps office overtime in the salary account', () => {
    const lines = salaryJournalLines('2027-01', [{ ...ids, overtimeAccountId: 's', salaryFils: 1000, overtimeFils: 500, advanceFils: 0 }]);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ accountId: 's', debit: '15.00' });
  });

  it('takes fines from the salary before the overtime', () => {
    expect(splitGross(90000, 30000)).toEqual({ salaryFils: 60000, overtimeFils: 30000 });
    expect(splitGross(20000, 30000)).toEqual({ salaryFils: 0, overtimeFils: 20000 });
    expect(splitGross(-500, 30000)).toEqual({ salaryFils: 0, overtimeFils: 0 });
  });

  it('cuts the oldest advance first and never more than the pay', () => {
    const advances = [
      { id: 'new', date: '2027-01-20', balanceFils: 90000, monthlyFils: null },
      { id: 'old', date: '2027-01-02', balanceFils: 50000, monthlyFils: 20000 },
      { id: 'paused', date: '2027-01-01', balanceFils: 50000, monthlyFils: 0 },
    ];
    expect(planAdvanceRecovery(100000, advances)).toEqual([{ advanceId: 'old', fils: 20000 }, { advanceId: 'new', fils: 80000 }]);
    expect(planAdvanceRecovery(0, advances)).toEqual([]);
  });

  it('takes older months, and not one that is still running or has not started', () => {
    expect(salaryMonthProblem('2026-10', '2027-03-05')).toBeNull();
    expect(salaryMonthProblem('2027-04', '2027-03-05')).toMatch(/not over yet/);
    expect(salaryMonthProblem('2027-03', '2027-03-31')).toMatch(/not over yet/);
    expect(salaryMonthProblem('2027-03', '2027-04-01')).toBeNull();
    expect(salaryMonthProblem('2027-13', '2027-03-05')).toBe('Choose a month.');
    expect(salaryMonthProblem('2027-01', '2027-03-05')).toBeNull();
    expect(salaryEntryDate('2027-02')).toBe('2027-02-28');
  });

  it('suggests the WPS amount from the bank and the rest from petty cash', () => {
    const line = { openFils: 250000, wpsFils: 200000, paidByBankFils: 0 };
    expect([suggestedPayFils(line, 'DEPOSIT'), suggestedPayFils(line, 'CASH')]).toEqual([200000, 50000]);
    const rest = { openFils: 50000, wpsFils: 200000, paidByBankFils: 200000 };
    expect([suggestedPayFils(rest, 'DEPOSIT'), suggestedPayFils(rest, 'CASH')]).toEqual([0, 50000]);
    expect(suggestedPayFils({ ...line, wpsFils: null }, 'DEPOSIT')).toBe(250000);
  });
});

describe('the advance form', () => {
  it('reads the monthly cut, where blank is no limit and zero stops it', () => {
    expect(readMonthlyRecovery('')).toEqual({ ok: true, value: null });
    expect(readMonthlyRecovery('0')).toEqual({ ok: true, value: '0.00' });
    expect(readMonthlyRecovery('250')).toMatchObject({ ok: true });
    expect(readMonthlyRecovery('-5').ok).toBe(false);
  });

  it('refuses a missing amount and does not accept a cheque', () => {
    expect(readAdvanceBody({ date: '2027-01-02', amount: '' }).ok).toBe(false);
    expect(readAdvanceBody(null).ok).toBe(false);
    expect(readAdvanceBody({ date: '2027-01-02', amount: '100', method: 'CHEQUE' })).toMatchObject({ ok: true, method: null });
  });
});

describe('a user who may not see salaries', () => {
  const mask = salaryMaskFrom([
    { id: 'ali', name: 'Ali', parentId: 'payable', employeeId: 'e1' },
    { id: 'omar', name: 'Omar', parentId: 'payable', employeeId: 'e2' },
  ]);
  const line = (accountId: string, debit: number, credit: number) => ({
    accountId, debit: new Prisma.Decimal(debit), credit: new Prisma.Decimal(credit), memo: 'Salary of Ali', partyName: 'Ali',
  });

  it('sees one total without names, and the entry still balances', () => {
    const source = [line('ali', 100, 0), line('omar', 50, 0), line('bank', 0, 150)];
    const lines = maskLines(mask, source);
    expect(lines.map((row) => [row.debit.toNumber(), row.credit.toNumber()])).toEqual([[150, 0], [0, 150]]);
    expect(JSON.stringify(lines)).not.toMatch(/Ali|Omar/);
    expect(source[0].debit.toNumber()).toBe(100);
  });

  it('sees other entries and everything with the permission as they are', () => {
    const other = [line('bank', 1, 0), line('cash', 0, 1)];
    expect(maskLines(mask, other)).toBe(other);
    expect(maskLines(null, other)).toBe(other);
    expect(touchesHiddenAccount(mask, other)).toBe(false);
    expect(maskedPaths(mask, new Map([['payable', 'Salary Payable'], ['ali', 'Salary Payable:Ali']])).get('ali')).toBe('Salary Payable');
  });
});

describe('fineLeftovers', () => {
  const fines = [{ fineId: 'a', fils: 3000 }, { fineId: 'b', fils: 5000 }];

  it('keeps what the pay cannot cover, from the last fine first', () => {
    expect(fineLeftovers(8000, fines)).toEqual([]);
    expect(fineLeftovers(5000, fines)).toEqual([{ fineId: 'b', fils: 3000 }]);
    expect(fineLeftovers(1000, fines)).toEqual([{ fineId: 'a', fils: 2000 }, { fineId: 'b', fils: 5000 }]);
    expect(fineLeftovers(-700, fines)).toEqual(fines);
  });
});
