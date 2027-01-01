import 'dotenv/config';
import { randomUUID } from 'crypto';

import { auth } from '@/auth';
import { GET as accountActivity } from '@/app/api/accounting/accounts/[id]/activity/route';
import { DELETE as deleteAccount, PATCH as patchAccount } from '@/app/api/accounting/accounts/[id]/route';
import { GET as listAccounts } from '@/app/api/accounting/accounts/route';
import { GET as getJournal } from '@/app/api/accounting/journals/[id]/route';
import { POST as reverseJournal } from '@/app/api/accounting/journals/[id]/reverse/route';
import { GET as listJournals, POST as postJournal } from '@/app/api/accounting/journals/route';
import { GET as trialBalance } from '@/app/api/accounting/trial-balance/route';
import { POST as createCompany } from '@/app/api/companies/route';
import { DELETE as deleteAdvance, PATCH as patchAdvance } from '@/app/api/hr/employees/[id]/advances/[advanceId]/route';
import { GET as listAdvances, POST as addAdvance } from '@/app/api/hr/employees/[id]/advances/route';
import { DELETE as deleteEmployee, PATCH as patchEmployee } from '@/app/api/hr/employees/[id]/route';
import { POST as importEmployees } from '@/app/api/hr/employees/import/bulk/route';
import { POST as createEmployee } from '@/app/api/hr/employees/route';
import { DELETE as cancelPayment } from '@/app/api/hr/payroll/runs/[id]/payments/[paymentId]/route';
import { POST as pay } from '@/app/api/hr/payroll/runs/[id]/payments/route';
import { DELETE as cancelMonth, GET as getMonth } from '@/app/api/hr/payroll/runs/[id]/route';
import { GET as listMonths, POST as finalize } from '@/app/api/hr/payroll/runs/route';
import { ensureAccountingDefaults } from '@/lib/accounting/defaults';
import { prisma } from '@/lib/db/prisma';
import { ensureDefaultPayTypes } from '@/lib/hr/payroll/seedPayTypes';

jest.mock('@/auth', () => ({ auth: jest.fn() }));

/** What the office does from the first employee to a paid month, on a company of its own that is removed at the end. */
describe('Employee salary use cases', () => {
  const token = randomUUID().slice(0, 8);
  const companyIds: string[] = [];
  let companyId = '';
  let bankId = '';
  let pettyId = '';
  const people: Record<'labour' | 'driver' | 'office' | 'hybrid', string> = { labour: '', driver: '', office: '', hybrid: '' };

  const signIn = (permissions: string[] | 'admin' = 'admin', activeCompanyId = companyId) => {
    (auth as jest.Mock).mockResolvedValue({
      user: { id: permissions === 'admin' ? null : 'nobody', isSuperAdmin: permissions === 'admin', permissions: permissions === 'admin' ? [] : permissions, activeCompanyId },
    });
  };
  const request = (method: string, body?: object, query = '') =>
    new Request(`http://localhost/api${query}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
  const params = <T extends object>(value: T) => ({ params: Promise.resolve(value) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async function read(response: Response): Promise<{ status: number; data: any; error?: string; code?: string }> {
    const json = await response.json();
    return { status: response.status, data: json.data, error: json.error, code: json.code ?? json.details?.code };
  }

  async function company(name: string) {
    const made = await read(await createCompany(request('POST', { name: `${name} ${token}` })));
    if (!made.data) throw new Error(made.error);
    companyIds.push(made.data.id);
    return made.data.id as string;
  }

  async function employee(fullName: string, employeeType?: string) {
    const made = await read(await createEmployee(request('POST', { fullName, ...(employeeType ? { profileExtension: { employeeType } } : {}) })));
    if (!made.data) throw new Error(made.error);
    return made.data.id as string;
  }

  async function setPay(employeeId: string, code: string, amounts: object) {
    const payType = await prisma.payType.findFirstOrThrow({ where: { companyId, code } });
    await prisma.employeeCompensation.create({
      data: { companyId, employeeId, payTypeId: payType.id, effectiveFrom: new Date('2027-01-01'), ...amounts },
    });
  }

  /** Monday to Saturday, 08:00 to 18:00 or longer in Dubai, with an hour of break. */
  async function attend(employeeId: string, month: string, endHourUtc = 14) {
    const [year, number] = month.split('-').map(Number);
    for (let day = 1; day <= new Date(Date.UTC(year, number, 0)).getUTCDate(); day += 1) {
      const at = (hour: number) => new Date(Date.UTC(year, number - 1, day, hour));
      if (at(0).getUTCDay() === 0) continue;
      await prisma.attendanceEntry.create({
        data: {
          companyId, employeeId, workDate: at(0), status: 'PRESENT', workflowStatus: 'APPROVED', basicHours: 9,
          checkInAt: at(4), breakStartAt: at(8), breakEndAt: at(9), checkOutAt: at(endHourUtc),
        },
      });
    }
  }

  const ledger = (employeeId: string, purpose: string) =>
    prisma.ledgerAccount.findFirst({ where: { companyId, employeeId, employeePurpose: purpose as 'PAYABLE' }, include: { parent: true } });

  /** Debit less credit, in fils. */
  async function balance(accountId: string | undefined) {
    if (!accountId) return 0;
    const sum = await prisma.journalLine.aggregate({
      where: { accountId, journalEntry: { status: 'SAVED' } },
      _sum: { debit: true, credit: true },
    });
    return Math.round((Number(sum._sum.debit ?? 0) - Number(sum._sum.credit ?? 0)) * 100);
  }
  const balanceOf = async (employeeId: string, purpose: string) => balance((await ledger(employeeId, purpose))?.id);

  async function expectBooksBalance() {
    const entries = await prisma.journalEntry.findMany({ where: { companyId }, include: { lines: true } });
    for (const entry of entries) {
      const diff = entry.lines.reduce((sum, line) => sum + Math.round(Number(line.debit) * 100) - Math.round(Number(line.credit) * 100), 0);
      expect(diff).toBe(0);
    }
  }

  const preview = async (month: string) => read(await listMonths(request('GET', undefined, `?preview=${month}`)));
  async function finalizeMonth(month: string, extra: object = {}) {
    const shown = await preview(month);
    if (!shown.data) throw new Error(shown.error);
    const { grossFils, netFils } = shown.data.totals;
    return read(await finalize(request('POST', { month, grossFils, netFils, ...extra })));
  }
  const month = async (id: string) => (await read(await getMonth(request('GET'), params({ id })))).data;

  beforeAll(async () => {
    jest.useFakeTimers({
      now: new Date('2027-03-05T08:00:00Z'),
      doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'hrtime', 'performance'],
    });
    signIn('admin', '');
    companyId = await company('Salary Test');
    signIn();
    await ensureDefaultPayTypes(prisma, companyId);
    const bank = await prisma.ledgerAccount.findFirstOrThrow({ where: { companyId, systemKey: 'bank' } });
    pettyId = (await prisma.ledgerAccount.findFirstOrThrow({ where: { companyId, systemKey: 'petty_cash' } })).id;
    bankId = randomUUID();
    await prisma.ledgerAccount.create({ data: { id: bankId, companyId, name: 'ABC Bank', parentId: bank.id, accountTypeId: bank.accountTypeId } });
  });

  afterAll(async () => {
    for (const id of companyIds) {
      const where = { companyId: id };
      await prisma.salaryPayment.deleteMany({ where });
      await prisma.employeeAdvanceRecovery.deleteMany({ where });
      await prisma.payRun.deleteMany({ where });
      await prisma.employeeAdvance.deleteMany({ where });
      await prisma.journalEntry.updateMany({ where, data: { reversedById: null, reversedFromId: null } });
      await prisma.journalEntry.deleteMany({ where });
      await prisma.ledgerAccount.deleteMany({ where: { ...where, employeeId: { not: null } } });
      await prisma.employee.deleteMany({ where });
        for (let round = 0; round < 4; round += 1) await prisma.ledgerAccount.deleteMany({ where: { ...where, children: { none: {} } } });
      await prisma.ledgerAccountType.deleteMany({ where });
      await prisma.ledgerStatementGroup.deleteMany({ where });
      await prisma.company.update({ where: { id }, data: { stockFallbackWarehouseId: null } });
      await prisma.warehouse.deleteMany({ where });
      await prisma.company.delete({ where: { id } });
    }
    jest.useRealTimers();
    await prisma.$disconnect();
  });

  it('a new company has the accounts, and each new employee gets theirs by type', async () => {
    people.labour = await employee('Ali Khan');
    people.driver = await employee('Driver Dev', 'DRIVER');
    people.office = await employee('Sara Office', 'OFFICE_STAFF');
    people.hybrid = await employee('Hasan Hybrid', 'HYBRID_STAFF');
    expect(await ledger(people.labour, 'LABOUR_SALARY')).toMatchObject({ name: 'Ali Khan', parent: { name: 'Labour Salary' } });
    expect(await ledger(people.driver, 'LABOUR_SALARY')).toMatchObject({ parent: { systemKey: 'labour_salary' } });
    expect(await ledger(people.office, 'OFFICE_SALARY')).toMatchObject({ parent: { name: 'Staff Salary' } });
    expect(await ledger(people.hybrid, 'OFFICE_SALARY')).toMatchObject({ parent: { systemKey: 'staff_salary' } });
    for (const id of Object.values(people)) expect(await ledger(id, 'PAYABLE')).toMatchObject({ parent: { name: 'Salary Payable' } });
    expect(await ledger(people.labour, 'ADVANCE')).toBeNull();
    expect(await ledger(people.labour, 'OVERTIME')).toBeNull();
  });

  it('an existing company uses the accounts it has, and its employees get theirs', async () => {
    const otherId = await company('Existing');
    const own = { companyId: otherId };
    await prisma.ledgerAccount.deleteMany({ where: { ...own, systemKey: { in: ['labour_salary', 'staff_salary'] } } });
    await prisma.ledgerAccount.deleteMany({ where: { ...own, systemKey: { in: ['labour_cost', 'staff_cost', 'labour_overtime', 'salary_payable'] } } });
    const before = await prisma.ledgerAccount.findFirstOrThrow({ where: { ...own, systemKey: 'staff_advance' } });
    await prisma.ledgerAccount.update({ where: { id: before.id }, data: { systemKey: null, name: 'STAFF ADVANCE' } });
    await prisma.ledgerAccountType.updateMany({ where: { ...own, systemKey: 'employee_asset' }, data: { systemKey: null } });
    await prisma.ledgerAccountType.deleteMany({ where: { ...own, systemKey: { in: ['employee_cost', 'employee_liability'] } } });
    // The names are taken by something that works the other way round.
    const revenue = await prisma.ledgerStatementGroup.findFirstOrThrow({ where: { ...own, normalSide: 'CREDIT', reportsOn: 'PROFIT_AND_LOSS' } });
    await prisma.ledgerAccountType.create({ data: { id: randomUUID(), ...own, name: 'Cost Of Goods Sold', statementGroupId: revenue.id, increaseSide: 'CREDIT' } });
    const old = await prisma.employee.create({ data: { ...own, employeeCode: 'OLD-1', fullName: 'Old Employee' } });
    await prisma.employee.create({ data: { ...own, employeeCode: 'OLD-2', fullName: 'Left Already', status: 'EXITED' } });

    await ensureAccountingDefaults(prisma, otherId);
    await ensureAccountingDefaults(prisma, otherId);
    const rows = await prisma.ledgerAccount.findMany({ where: own, include: { accountType: true } });
    expect(rows.find((row) => row.id === before.id)).toMatchObject({ systemKey: 'staff_advance', name: 'STAFF ADVANCE' });
    expect(rows.find((row) => row.systemKey === 'labour_cost')?.accountType.name).toBe('Cost of Goods Sold (Labour)');
    expect(rows.filter((row) => row.employeeId).map((row) => row.employeePurpose).sort()).toEqual(['LABOUR_SALARY', 'PAYABLE']);
    expect(rows.every((row) => !row.employeeId || row.employeeId === old.id)).toBe(true);
  });

  it('a rename, a shared name and a type change keep the accounts right', async () => {
    const first = await employee('Same Name');
    const second = await employee('Same Name');
    const code = async (id: string) => (await prisma.employee.findUniqueOrThrow({ where: { id } })).employeeCode;
    expect((await ledger(first, 'PAYABLE'))?.name).toBe(`Same Name (${await code(first)})`);
    const change = async (id: string, body: object) => expect((await read(await patchEmployee(request('PATCH', body), params({ id })))).status).toBe(200);
    await change(second, { fullName: 'Other Name' });
    expect((await ledger(first, 'PAYABLE'))?.name).toBe('Same Name');
    expect((await ledger(second, 'PAYABLE'))?.name).toBe('Other Name');

    // Both names change places in one Excel import, which also adds someone new.
    const added = `NEW-${token}`;
    const sent = await read(await importEmployees(request('POST', {
      newRows: [{ employeeCode: added, fullName: 'From Excel' }],
      updateRows: [
        { id: first, employeeCode: await code(first), fullName: 'Other Name' },
        { id: second, employeeCode: await code(second), fullName: 'Same Name' },
      ],
    })));
    expect([sent.status, sent.error]).toEqual([200, undefined]);
    const fresh = await prisma.employee.findFirstOrThrow({ where: { companyId, fullName: 'From Excel' } });
    expect(await ledger(fresh.id, 'PAYABLE')).toMatchObject({ name: 'From Excel' });
    expect((await ledger(first, 'PAYABLE'))?.name).toBe('Other Name');
    expect((await ledger(second, 'PAYABLE'))?.name).toBe('Same Name');

    await change(second, { profileExtension: { employeeType: 'OFFICE_STAFF' } });
    expect(await ledger(second, 'LABOUR_SALARY')).toBeNull();
    expect(await ledger(second, 'OFFICE_SALARY')).toMatchObject({ name: 'Same Name' });

    for (const id of [first, second, fresh.id]) {
      expect((await read(await deleteEmployee(request('DELETE'), params({ id })))).status).toBe(200);
      expect(await prisma.ledgerAccount.count({ where: { employeeId: id } })).toBe(0);
    }
  });

  it('an employee account cannot be renamed, deleted or switched off by hand', async () => {
    const account = await ledger(people.labour, 'PAYABLE');
    const id = account?.id ?? '';
    const body = { name: 'Someone', accountTypeId: account?.accountTypeId, parentId: account?.parentId, isActive: true };
    expect((await read(await patchAccount(request('PATCH', body), params({ id })))).status).toBeGreaterThanOrEqual(400);
    expect((await read(await patchAccount(request('PATCH', { ...body, name: 'Ali Khan', isActive: false }), params({ id })))).status).toBeGreaterThanOrEqual(400);
    expect((await read(await deleteAccount(request('DELETE'), params({ id })))).status).toBeGreaterThanOrEqual(400);
    expect(await ledger(people.labour, 'PAYABLE')).toMatchObject({ name: 'Ali Khan', isActive: true });
  });

  const give = async (employeeId: string, body: object) => read(await addAdvance(request('POST', body), params({ id: employeeId })));

  it('an advance is posted once, can be cancelled, and is checked first', async () => {
    const formId = randomUUID();
    const body = { formId, date: '2027-01-10', amount: '500', method: 'CASH', paidFromAccountId: pettyId };
    const twice = await Promise.all([give(people.labour, body), give(people.labour, body)]);
    expect(twice.map((row) => row.data?.id)).toEqual([formId, formId]);
    expect(await balanceOf(people.labour, 'ADVANCE')).toBe(50000);
    expect(await balance(pettyId)).toBe(-50000);

    expect((await give(people.labour, { ...body, formId: randomUUID(), paidFromAccountId: bankId })).error).toBe('Choose petty cash.');
    expect((await give(people.labour, { ...body, formId: randomUUID(), date: '2027-03-06' })).status).toBe(400);
    expect((await give(people.labour, { ...body, formId: randomUUID(), method: 'CHEQUE' })).status).toBe(400);

    const byBank = await give(people.labour, { ...body, formId: randomUUID(), method: 'DEPOSIT', paidFromAccountId: bankId, amount: '100' });
    const target = params({ id: people.labour, advanceId: byBank.data.id });
    expect((await read(await deleteAdvance(request('DELETE'), target))).data).toEqual({ cancelled: true });
    expect((await read(await deleteAdvance(request('DELETE'), target))).status).toBe(409);
    expect(await balance(bankId)).toBe(0);
    expect(await balanceOf(people.labour, 'ADVANCE')).toBe(50000);
  });

  it('an older record is posted as an opening balance', async () => {
    const old = await prisma.employeeAdvance.create({
      data: { companyId, employeeId: people.office, advanceDate: new Date('2026-11-05'), amount: 1000, note: 'Old' },
    });
    const list = async () => (await read(await listAdvances(request('GET'), params({ id: people.office })))).data.advances;
    expect(await list()).toMatchObject([{ state: 'NOT_POSTED', balance: 0 }]);
    const target = params({ id: people.office, advanceId: old.id });
    const body = { date: '2026-11-05', amount: '1000', note: 'Old', method: 'OPENING', monthlyRecovery: '300' };
    expect((await read(await patchAdvance(request('PATCH', body), target))).status).toBe(200);
    expect(await list()).toMatchObject([{ state: 'OPEN', balance: 1000, paidFrom: 'Opening balance', monthlyRecovery: 300 }]);
    const equity = await prisma.ledgerAccount.findFirstOrThrow({ where: { companyId, systemKey: 'opening_balance_equity' } });
    expect(await balance(equity.id)).toBe(-100000);
    // A posted advance keeps its amount, whatever is sent.
    await patchAdvance(request('PATCH', { ...body, amount: '9', monthlyRecovery: '400' }), target);
    expect(await list()).toMatchObject([{ amount: 1000, monthlyRecovery: 400 }]);
  });

  let january = '';
  let posted: Record<string, { salaryFils: number; overtimeFils: number; grossFils: number; advanceFils: number; netFils: number }> = {};

  it('a month is posted once, even with two clicks, and every employee balances', async () => {
    await setPay(people.labour, 'DAILY_WAGE_9_10', { dailyRate: 90 });
    await setPay(people.driver, 'DAILY_WAGE_9_10', { dailyRate: 100 });
    await setPay(people.office, 'OFFICE_CALENDAR_DEDUCT', { monthlyBasic: 3000, wpsTransferAmount: 2000 });
    await setPay(people.hybrid, 'HOURLY_SPLIT', { monthlyBasic: 2600, monthlyAllowance: 0 });
    await attend(people.labour, '2027-01', 16);
    await attend(people.driver, '2027-01');
    await attend(people.office, '2027-01');
    await attend(people.hybrid, '2027-01', 16);

    const shown = await preview('2027-01');
    expect(shown.data).toMatchObject({ entryDate: '2027-01-31', manualEntries: [], withoutSalary: [] });
    posted = Object.fromEntries(shown.data.rows.map((row: { employeeId: string }) => [row.employeeId, row]));
    // 26 days of 90, and 2 hours of overtime a day at 90% of the hourly 10.
    expect(posted[people.labour]).toMatchObject({ salaryFils: 234000, overtimeFils: 46800, advanceFils: 50000, netFils: 230800 });
    expect(posted[people.driver]).toMatchObject({ salaryFils: 260000, overtimeFils: 0, netFils: 260000 });
    expect(posted[people.office]).toMatchObject({ grossFils: 300000, advanceFils: 40000, netFils: 260000 });
    expect(posted[people.hybrid].overtimeFils).toBeGreaterThan(0);

    const { grossFils, netFils } = shown.data.totals;
    expect((await read(await finalize(request('POST', { month: '2027-01', grossFils: grossFils - 1, netFils })))).status).toBe(409);
    const both = await Promise.all([1, 2].map(async () => read(await finalize(request('POST', { month: '2027-01', grossFils, netFils })))));
    expect(both.map((row) => row.status).sort()).toEqual([201, 409]);
    january = both.find((row) => row.status === 201)?.data.id;
    expect(await prisma.journalEntry.count({ where: { companyId, idempotencyKey: { startsWith: 'salary-month:' } } })).toBe(1);

    expect(await balanceOf(people.labour, 'LABOUR_SALARY')).toBe(234000);
    expect(await balanceOf(people.labour, 'OVERTIME')).toBe(46800);
    expect(await balanceOf(people.labour, 'PAYABLE')).toBe(-230800);
    expect(await balanceOf(people.labour, 'ADVANCE')).toBe(0);
    expect(await balanceOf(people.office, 'OFFICE_SALARY')).toBe(300000);
    expect(await balanceOf(people.office, 'ADVANCE')).toBe(60000);
    expect(await balanceOf(people.hybrid, 'OFFICE_SALARY')).toBe(posted[people.hybrid].grossFils);
    expect(await ledger(people.hybrid, 'OVERTIME')).toBeNull();
    await expectBooksBalance();
  });

  it('salaries are paid in parts, never twice, and a payment can be cancelled', async () => {
    const lineOf = async (employeeId: string) => (await month(january)).lines.find((line: { employeeId: string }) => line.employeeId === employeeId);
    const send = async (body: object) => read(await pay(request('POST', body), params({ id: january })));
    const office = await lineOf(people.office);
    const labour = await lineOf(people.labour);
    const wps = { date: '2027-02-03', method: 'DEPOSIT', accountId: bankId, lines: [{ lineId: office.id, amount: '2000.00', openFils: office.openFils }] };
    const twice = await Promise.all([send(wps), send(wps)]);
    expect(twice.map((row) => row.status).sort()).toEqual([201, 409]);
    expect(await balanceOf(people.office, 'PAYABLE')).toBe(-60000);

    const cash = { date: '2027-02-03', method: 'CASH', accountId: pettyId };
    expect((await send({ ...cash, lines: [{ lineId: office.id, amount: '601', openFils: 60000 }] })).error).toMatch(/600\.00 left/);
    expect((await send({ ...cash, date: '2026-12-31', lines: [{ lineId: office.id, amount: '1', openFils: 60000 }] })).status).toBe(400);
    expect((await send({ ...cash, lines: [] })).status).toBe(400);
    const rest = await send({ ...cash, lines: [
      { lineId: office.id, amount: '600', openFils: 60000 },
      { lineId: labour.id, amount: '308', openFils: labour.openFils },
    ] });
    expect(rest.status).toBe(201);
    expect(await lineOf(people.office)).toMatchObject({ openFils: 0, paidByBankFils: 200000 });
    expect(await lineOf(people.labour)).toMatchObject({ openFils: 200000 });
    expect(await balance(pettyId)).toBe(-50000 - 60000 - 30800);

    expect((await read(await cancelMonth(request('DELETE'), params({ id: january })))).error).toMatch(/already paid/);
    const target = params({ id: january, paymentId: rest.data.id });
    expect((await read(await cancelPayment(request('DELETE'), target))).status).toBe(200);
    expect((await read(await cancelPayment(request('DELETE'), target))).status).toBe(409);
    expect(await lineOf(people.labour)).toMatchObject({ openFils: 230800 });
    expect(await balance(pettyId)).toBe(-50000);
    await expectBooksBalance();
  });

  it('a salary entry cannot be reversed or changed from the Journal page', async () => {
    const entry = await prisma.journalEntry.findFirstOrThrow({ where: { companyId, idempotencyKey: { startsWith: 'salary-month:' } } });
    const result = await read(await reverseJournal(request('POST', { idempotencyKey: randomUUID(), entryDate: '2027-03-05' }), params({ id: entry.id })));
    expect(result).toMatchObject({ status: 409, error: expect.stringMatching(/posted from another document/) });
  });

  it('a late attendance change shows up, and the month can be cancelled and posted again', async () => {
    const day = await prisma.attendanceEntry.findFirstOrThrow({ where: { companyId, employeeId: people.driver } });
    await prisma.attendanceEntry.delete({ where: { id: day.id } });
    const changes = await read(await getMonth(request('GET', undefined, '?changes=1'), params({ id: january })));
    expect(changes.data).toMatchObject([{ employeeId: people.driver, postedFils: 260000, nowFils: 250000 }]);

    const advance = await prisma.employeeAdvance.findFirstOrThrow({ where: { companyId, employeeId: people.labour, cancelledAt: null } });
    const target = params({ id: people.labour, advanceId: advance.id });
    expect((await read(await deleteAdvance(request('DELETE'), target))).error).toMatch(/already cut/);

    const payment = (await month(january)).payments.find((row: { cancelled: boolean }) => !row.cancelled);
    await cancelPayment(request('DELETE'), params({ id: january, paymentId: payment.id }));
    expect((await read(await cancelMonth(request('DELETE'), params({ id: january })))).status).toBe(200);
    for (const id of Object.values(people)) expect(await balanceOf(id, 'PAYABLE')).toBe(0);
    expect(await balanceOf(people.labour, 'ADVANCE')).toBe(50000);
    expect(await balanceOf(people.office, 'ADVANCE')).toBe(100000);

    const again = await finalizeMonth('2027-01');
    expect(again.status).toBe(201);
    january = again.data.id;
    expect(await balanceOf(people.driver, 'PAYABLE')).toBe(-250000);
    expect(await balanceOf(people.labour, 'ADVANCE')).toBe(0);
    await expectBooksBalance();
  });

  it('a salary entry typed by hand in the month is pointed out before posting', async () => {
    await attend(people.labour, '2027-02');
    await prisma.employeeFine.create({
      data: { companyId, employeeId: people.labour, fineDate: new Date('2027-02-10'), description: 'Late', amount: 100, status: 'APPROVED', installments: { create: { companyId, payrollMonth: '2027-02', amount: 100, sequence: 1 } } },
    });
    const wages = await ledger(people.labour, 'LABOUR_SALARY');
    const typed = await read(await postJournal(request('POST', {
      entryDate: '2027-02-15',
      idempotencyKey: randomUUID(),
      lines: [{ accountId: wages?.id, debit: '50' }, { accountId: pettyId, credit: '50' }],
    })));
    expect(typed.status).toBe(201);
    expect((await preview('2027-02')).data.manualEntries).toMatchObject([{ id: typed.data.id, amountFils: 5000 }]);
    expect(await finalizeMonth('2027-02')).toMatchObject({ status: 409 });
    expect(await finalizeMonth('2027-02', { acceptManualEntries: true })).toMatchObject({ status: 201 });
    // 24 days of 90 less the fine, and the hand-typed 50.
    expect(await balanceOf(people.labour, 'LABOUR_SALARY')).toBe(234000 + 216000 - 10000 + 5000);
    expect((await preview('2026-11')).error).toMatch(/no attendance/);
    expect((await preview('2027-02')).error).toMatch(/already finalized/);
  });

  it('an older month is posted after newer ones, dated in that month, and only for people with attendance', async () => {
    await prisma.employeeCompensation.updateMany({ where: { companyId }, data: { effectiveFrom: new Date('2026-12-01') } });
    await attend(people.labour, '2026-12');
    await attend(people.labour, '2027-03');
    // One day of work with a fine above its pay: nothing is posted, and the preview names them.
    await prisma.attendanceEntry.create({ data: { companyId, employeeId: people.driver, workDate: new Date('2026-12-01'), status: 'PRESENT', workflowStatus: 'APPROVED', basicHours: 9, checkInAt: new Date('2026-12-01T04:00:00Z'), checkOutAt: new Date('2026-12-01T13:00:00Z') } });
    await prisma.employeeFine.create({
      data: { companyId, employeeId: people.driver, fineDate: new Date('2026-12-01'), description: 'Damage', amount: 500, status: 'APPROVED', installments: { create: { companyId, payrollMonth: '2026-12', amount: 500, sequence: 1 } } },
    });
    const given = await give(people.labour, { formId: randomUUID(), date: '2026-12-20', amount: '70', method: 'CASH', paidFromAccountId: pettyId });
    expect(given.status).toBe(201);
    expect((await read(await listMonths(request('GET')))).data.openMonths).toEqual(['2026-12']);
    expect((await preview('2027-03')).error).toMatch(/not over yet/);
    const early = await read(await finalize(request('POST', { month: '2027-03', grossFils: 0, netFils: 0 })));
    expect(early).toMatchObject({ status: 400, error: expect.stringMatching(/not over yet/) });

    const before = { cost: await balanceOf(people.labour, 'LABOUR_SALARY'), office: await balanceOf(people.office, 'OFFICE_SALARY') };
    const shown = await preview('2026-12');
    expect(shown.data).toMatchObject({ entryDate: '2026-12-31' });
    expect(shown.data.rows.map((row: { employeeId: string }) => row.employeeId)).toEqual([people.labour]);
    expect(shown.data.withoutAttendance.map((row: { employeeId: string }) => row.employeeId)).toContain(people.office);
    expect(shown.data.nothingToPay).toMatchObject([{ employeeId: people.driver }]);
    expect(shown.data).toMatchObject({ fineCarryMonth: '2027-03', carriedFines: [{ employeeId: people.driver, fils: 40000 }] });
    const done = await finalizeMonth('2026-12');
    expect(done.status).toBe(201);
    // The day's 100 is cut in December. The other 400 waits for March, as January and February are finalized.
    const parts = await prisma.employeeFineInstallment.findMany({ where: { companyId, fine: { employeeId: people.driver } }, orderBy: { sequence: 'asc' } });
    expect(parts.map((row) => [row.payrollMonth, Number(row.amount), row.sequence])).toEqual([['2026-12', 100, 1], ['2027-03', 400, 2]]);
    // 27 days of 90, and the December advance is cut from it.
    expect(await balanceOf(people.labour, 'LABOUR_SALARY') - before.cost).toBe(243000);
    expect(await balanceOf(people.office, 'OFFICE_SALARY')).toBe(before.office);
    const old = await month(done.data.id);
    expect(old).toMatchObject({ entryDate: '2026-12-31', lines: [{ advanceFils: 7000, openFils: 236000 }] });
    const paid = await read(await pay(request('POST', {
      date: '2026-12-31', method: 'CASH', accountId: pettyId, lines: [{ lineId: old.lines[0].id, amount: '2360', openFils: 236000 }],
    }), params({ id: done.data.id })));
    expect(paid.status).toBe(201);
    expect((await finalizeMonth('2026-12').catch((error: Error) => error.message))).toMatch(/already finalized/);
    await expectBooksBalance();
  });

  it('a type change keeps the old months where they are', async () => {
    await patchEmployee(request('PATCH', { profileExtension: { employeeType: 'OFFICE_STAFF' } }), params({ id: people.driver }));
    expect(await balanceOf(people.driver, 'LABOUR_SALARY')).toBe(250000);
    expect(await ledger(people.driver, 'OFFICE_SALARY')).toMatchObject({ name: 'Driver Dev' });
    expect((await read(await deleteEmployee(request('DELETE'), params({ id: people.driver })))).status).toBeGreaterThanOrEqual(400);
  });

  it('someone without the compensation permission sees totals, no names and no salary page', async () => {
    const full = JSON.stringify((await read(await trialBalance())).data);
    expect(full).toContain('Ali Khan');
    const payable = await prisma.ledgerAccount.findFirstOrThrow({ where: { companyId, systemKey: 'salary_payable' } });
    const mine = await ledger(people.labour, 'PAYABLE');
    const entry = await prisma.journalEntry.findFirstOrThrow({ where: { companyId, idempotencyKey: { startsWith: 'employee-advance:' } } });
    const range = '?from=2027-01-01&to=2027-03-05';

    signIn(['accounting.manage']);
    const shown = {
      accounts: await read(await listAccounts(request('GET') as never)),
      journals: await read(await listJournals(request('GET'))),
      journal: await read(await getJournal(request('GET'), params({ id: entry.id }))),
      trial: await read(await trialBalance()),
      activity: await read(await accountActivity(request('GET', undefined, range), params({ id: payable.id }))),
    };
    const own = await read(await accountActivity(request('GET', undefined, range), params({ id: mine?.id ?? '' })));
    for (const [name, result] of Object.entries(shown)) {
      expect([name, result.status]).toEqual([name, 200]);
      expect(JSON.stringify(result.data)).not.toMatch(/Ali Khan|Sara Office|Driver Dev|Hasan Hybrid/);
    }
    expect(JSON.stringify(own.data ?? {})).not.toContain('Ali Khan');
    expect(own.status).toBeGreaterThanOrEqual(400);
    expect((await read(await listMonths(request('GET')))).status).toBe(403);
    expect((await give(people.labour, { date: '2027-03-01', amount: '1', method: 'CASH', paidFromAccountId: pettyId })).status).toBe(403);
    signIn();
  });
});
