import type { Prisma, PrismaClient } from '@prisma/client';

import { dubaiToday } from '@/lib/accounting/supplierPayables';
import { epsilonToFils } from '@/lib/accounting/vatRate';
import { openInvoicesFils } from '@/lib/customers/customerLedger';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';

type Db = PrismaClient | Prisma.TransactionClient;

export type DashboardBalance = {
  /** Balance of the receivable or payable ledgers, as on the trial balance. */
  total: number;
  /** The part of it that is unpaid invoices or bills. The rest is journal entries. */
  open: number;
  openCount: number;
};

export type DashboardCheque = {
  key: string;
  type: 'RECEIVABLE' | 'PAYABLE';
  partyName: string;
  /** YYYY-MM-DD */
  date: string;
  amount: number;
};

export type DashboardOverview = {
  receivable?: DashboardBalance;
  payable?: DashboardBalance;
  /** Cheques dated today or earlier that are not cleared yet, oldest first. */
  chequesDue?: DashboardCheque[];
  jobs?: { active: number; customers: number };
};

async function ledgerDebitLessCreditFils(db: Db, companyId: string, systemKey: string): Promise<number> {
  const sum = await db.journalLine.aggregate({
    where: { companyId, account: { accountType: { systemKey } }, journalEntry: { status: 'SAVED' } },
    _sum: { debit: true, credit: true },
  });
  return epsilonToFils(decimalToNumberOrZero(sum._sum.debit)) - epsilonToFils(decimalToNumberOrZero(sum._sum.credit));
}

async function loadReceivable(db: Db, companyId: string): Promise<DashboardBalance> {
  const [totalFils, invoices] = await Promise.all([
    ledgerDebitLessCreditFils(db, companyId, 'accounts_receivable'),
    db.salesInvoice.findMany({
      // Older invoices without a receivable ledger were never posted, so they owe nothing here.
      where: { companyId, status: 'ISSUED', receivableAccountId: { not: null }, paymentJournalEntryId: null },
      select: {
        receivableAccountId: true,
        subtotal: true,
        vatAmount: true,
        paymentJournalEntryId: true,
        receipts: { select: { amount: true, voidedAt: true } },
      },
    }),
  ]);
  const open = invoices.map((invoice) => openInvoicesFils([invoice])).filter((fils) => fils > 0);
  return { total: totalFils / 100, open: open.reduce((sum, fils) => sum + fils, 0) / 100, openCount: open.length };
}

async function loadPayable(db: Db, companyId: string): Promise<DashboardBalance> {
  const [totalFils, bills] = await Promise.all([
    ledgerDebitLessCreditFils(db, companyId, 'accounts_payable'),
    db.supplierBill.findMany({
      where: { companyId, voidedAt: null },
      select: { total: true, payments: { where: { voidedAt: null }, select: { amount: true } } },
    }),
  ]);
  const open = bills
    .map((bill) => bill.payments.reduce(
      (left, payment) => left - epsilonToFils(decimalToNumberOrZero(payment.amount)),
      epsilonToFils(decimalToNumberOrZero(bill.total)),
    ))
    .filter((fils) => fils > 0);
  return {
    total: totalFils === 0 ? 0 : -totalFils / 100,
    open: open.reduce((sum, fils) => sum + fils, 0) / 100,
    openCount: open.length,
  };
}

async function loadChequesDue(db: Db, companyId: string): Promise<DashboardCheque[]> {
  const where = { companyId, status: 'PENDING' as const, chequeDate: { lte: dubaiToday() } };
  const [received, issued] = await Promise.all([
    db.customerCheque.findMany({
      where,
      select: {
        id: true,
        amount: true,
        chequeDate: true,
        invoice: { select: { customer: { select: { name: true } } } },
      },
    }),
    db.supplierCheque.findMany({
      where,
      select: {
        id: true,
        amount: true,
        chequeDate: true,
        payment: { select: { bill: { select: { supplier: { select: { name: true } } } } } },
      },
    }),
  ]);
  return [
    ...received.map((row) => ({
      key: `RECEIVABLE:${row.id}`,
      type: 'RECEIVABLE' as const,
      partyName: row.invoice.customer.name,
      date: row.chequeDate.toISOString().slice(0, 10),
      amount: decimalToNumberOrZero(row.amount),
    })),
    ...issued.map((row) => ({
      key: `PAYABLE:${row.id}`,
      type: 'PAYABLE' as const,
      partyName: row.payment.bill.supplier.name,
      date: row.chequeDate.toISOString().slice(0, 10),
      amount: decimalToNumberOrZero(row.amount),
    })),
  ].sort((left, right) => left.date.localeCompare(right.date));
}

async function loadActiveJobs(db: Db, companyId: string) {
  // Variations belong to their parent job, so only parent jobs are counted.
  const perCustomer = await db.job.groupBy({
    by: ['customerId'],
    where: { companyId, parentJobId: null, status: 'ACTIVE' },
    _count: { _all: true },
  });
  return { active: perCustomer.reduce((sum, row) => sum + row._count._all, 0), customers: perCustomer.length };
}

/** Money and job figures of the main dashboard. A part the user may not see is left out. */
export async function loadDashboardOverview(
  db: Db,
  companyId: string,
  access: { accounting: boolean; jobs: boolean },
): Promise<DashboardOverview> {
  const [money, jobs] = await Promise.all([
    access.accounting
      ? Promise.all([loadReceivable(db, companyId), loadPayable(db, companyId), loadChequesDue(db, companyId)])
      : null,
    access.jobs ? loadActiveJobs(db, companyId) : null,
  ]);
  return {
    ...(money ? { receivable: money[0], payable: money[1], chequesDue: money[2] } : {}),
    ...(jobs ? { jobs } : {}),
  };
}
