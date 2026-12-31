import type { Prisma } from '@prisma/client';

import { familyTotalFils, shareInvoice, type JobValue } from '@/lib/customers/customerJobMoney';
import { decimalToFils, invoiceOpenBalance } from '@/lib/sales/invoicePosting';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';

export const JOB_VALUE_SELECT = { id: true, lpoValue: true, jobWorkValue: true, lpoNumber: true } satisfies Prisma.JobSelect;

/** The job on an invoice, with what is needed to bill it on its parent job. */
const INVOICE_JOB_SELECT = {
  ...JOB_VALUE_SELECT,
  jobNumber: true,
  customerId: true,
  variations: { select: { ...JOB_VALUE_SELECT, customerId: true } },
  parentJob: {
    select: {
      ...JOB_VALUE_SELECT,
      jobNumber: true,
      customerId: true,
      variations: { select: { ...JOB_VALUE_SELECT, customerId: true } },
    },
  },
} satisfies Prisma.JobSelect;

/** What `invoiceJobShares` reads from an invoice. */
export const INVOICE_SHARE_SELECT = {
  status: true,
  subtotal: true,
  vatAmount: true,
  receivableAccountId: true,
  paymentJournalEntryId: true,
  job: { select: INVOICE_JOB_SELECT },
  jobs: { orderBy: { sortOrder: 'asc' }, select: { job: { select: INVOICE_JOB_SELECT } } },
  // Older invoices store the job on the purchase order only.
  salesQuery: { select: { job: { select: INVOICE_JOB_SELECT } } },
  receipts: { where: { voidedAt: null }, orderBy: { receiptDate: 'desc' }, select: { amount: true, receiptDate: true } },
} satisfies Prisma.SalesInvoiceSelect;

/** Invoices whose money belongs to jobs. A proforma that has its invoice is left out: the invoice counts instead. */
export const LISTED_INVOICE_WHERE = {
  status: { not: 'VOID' },
  proformaInvoices: { none: { status: { not: 'VOID' } } },
} satisfies Prisma.SalesInvoiceWhereInput;

export function jobValue(job: { lpoValue: Prisma.Decimal | null; jobWorkValue: Prisma.Decimal | null; lpoNumber: string | null }): JobValue {
  // A job value may be saved below zero, which decimalToFils refuses.
  const fils = (value: Prisma.Decimal | null) => Math.round(decimalToNumberOrZero(value) * 100);
  return { lpoFils: fils(job.lpoValue), workFils: fils(job.jobWorkValue), lpoNumber: job.lpoNumber };
}

/** The money of one invoice, and what of it falls on each job it bills. */
export function invoiceJobShares(row: Prisma.SalesInvoiceGetPayload<{ select: typeof INVOICE_SHARE_SELECT }>) {
  const netFils = decimalToFils(row.subtotal);
  const totalFils = netFils + decimalToFils(row.vatAmount);
  const receiptPaidFils = row.receipts.reduce((sum, receipt) => sum + decimalToFils(receipt.amount), 0);
  const legacyPaid = Boolean(row.paymentJournalEntryId);
  const counted = row.status === 'ISSUED' && Boolean(row.receivableAccountId);
  const { paidFils, openFils } = counted ? invoiceOpenBalance({ totalFils, receiptPaidFils, legacyPaid }) : { paidFils: 0, openFils: 0 };
  const single = row.job ?? row.salesQuery?.job;
  const invoiceJobs = row.jobs.length > 0 ? row.jobs.map((item) => item.job) : single ? [single] : [];
  // The bill is on the parent job, so an invoice made on a variation counts there, and only once.
  const billed = new Map(invoiceJobs.map((job) => {
    const root = job.parentJob && job.parentJob.customerId === job.customerId ? job.parentJob : job;
    return [root.id, root] as const;
  }));
  const shares = shareInvoice(
    { totalFils, netFils, paidFils, openFils },
    [...billed.values()].map((job) => ({
      id: job.id,
      totalFils: familyTotalFils(jobValue(job), job.variations.filter((item) => item.customerId === job.customerId).map(jobValue)),
    })),
  );
  return { totalFils, receiptPaidFils, legacyPaid, counted, openFils, invoiceJobs, billed, shares };
}
