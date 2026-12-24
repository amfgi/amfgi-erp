import type { Prisma, PrismaClient } from '@prisma/client';

import { jobTotal, shareInvoice, type JobInvoiceShare, type JobTotalSource } from '@/lib/customers/customerJobMoney';
import { customerInvoiceHref } from '@/lib/customers/customerHistoryRules';
import { decimalToFils, invoiceListLabel, invoiceOpenBalance } from '@/lib/sales/invoicePosting';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';

type Db = PrismaClient | Prisma.TransactionClient;

export type CustomerJobRow = {
  id: string;
  jobNumber: string;
  parentJobId: string | null;
  projectName: string | null;
  description: string | null;
  site: string | null;
  status: 'ACTIVE' | 'COMPLETED' | 'ON_HOLD' | 'CANCELLED';
  startDate: Date | null;
  endDate: Date | null;
  lpoNumber: string | null;
  lpoDate: Date | null;
  quotationNumber: string | null;
  quotationDate: Date | null;
  projectType: string | null;
  projectQtyArea: string | null;
  contactPerson: string | null;
  salesPerson: string | null;
  progressPercent: number;
  isProvisional: boolean;
  /** Null when not entered, or when this user may not see it. */
  totalFils: number | null;
  totalSource: JobTotalSource | null;
};

export type CustomerJobInvoice = {
  id: string;
  reference: string;
  occurredOn: string;
  status: string;
  /** Posted, so its money counts. A draft or proforma is only listed. */
  counted: boolean;
  /** The last day money was received on it. */
  lastReceivedOn: string | null;
  href: string | null;
  jobNumbers: string[];
  shares: JobInvoiceShare[];
};

export type CustomerJobsData = {
  canViewTotals: boolean;
  jobs: CustomerJobRow[];
  /** Null when this user may not see payments. */
  invoices: CustomerJobInvoice[] | null;
  /** Still to be received on the customer's invoices that are not on any of these jobs. */
  unlinkedDueFils: number;
};

const JOB_TOTAL_SELECT = { id: true, jobNumber: true, lpoValue: true, jobWorkValue: true } satisfies Prisma.JobSelect;

function totalOf(job: { lpoValue: Prisma.Decimal | null; jobWorkValue: Prisma.Decimal | null }) {
  // A job value may be saved below zero, which decimalToFils refuses.
  const fils = (value: Prisma.Decimal | null) => Math.round(decimalToNumberOrZero(value) * 100);
  return jobTotal({ lpoFils: fils(job.lpoValue), workFils: fils(job.jobWorkValue) });
}

function ymd(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/** Every job and variation of one customer, with the invoices on them. */
export async function loadCustomerJobs(
  db: Db,
  input: { companyId: string; customerId: string; canViewTotals: boolean; canViewMoney: boolean; canOpenInvoices: boolean },
): Promise<CustomerJobsData> {
  const { companyId, customerId } = input;
  const jobs = await db.job.findMany({
    where: { customerId, companyId },
    select: {
      ...JOB_TOTAL_SELECT,
      parentJobId: true,
      projectName: true,
      description: true,
      site: true,
      status: true,
      startDate: true,
      endDate: true,
      lpoNumber: true,
      lpoDate: true,
      quotationNumber: true,
      quotationDate: true,
      projectType: true,
      projectQtyArea: true,
      contactPerson: true,
      salesPerson: true,
      executionProgressPercent: true,
      isProvisional: true,
    },
    orderBy: { createdAt: 'desc' },
  });
  const rows = jobs.map(({ lpoValue, jobWorkValue, executionProgressPercent, ...job }) => {
    const total = input.canViewTotals ? totalOf({ lpoValue, jobWorkValue }) : null;
    return {
      ...job,
      progressPercent: Number(executionProgressPercent),
      totalFils: total?.totalFils ?? null,
      totalSource: total?.source ?? null,
    };
  });
  if (!input.canViewMoney) return { canViewTotals: input.canViewTotals, jobs: rows, invoices: null, unlinkedDueFils: 0 };

  const invoices = await db.salesInvoice.findMany({
    where: {
      companyId,
      status: { not: 'VOID' },
      // A proforma that has its invoice is left out: the invoice is listed instead.
      proformaInvoices: { none: { status: { not: 'VOID' } } },
      OR: [
        { customerId },
        { job: { customerId } },
        { jobs: { some: { job: { customerId } } } },
      ],
    },
    select: {
      id: true,
      customerId: true,
      invoiceNumber: true,
      proformaNumber: true,
      status: true,
      kind: true,
      invoiceDate: true,
      subtotal: true,
      vatAmount: true,
      receivableAccountId: true,
      paymentJournalEntryId: true,
      paymentJournal: { select: { entryDate: true } },
      job: { select: JOB_TOTAL_SELECT },
      jobs: { orderBy: { sortOrder: 'asc' }, select: { job: { select: JOB_TOTAL_SELECT } } },
      // Older invoices store the job on the purchase order only.
      salesQuery: { select: { job: { select: JOB_TOTAL_SELECT } } },
      receipts: { where: { voidedAt: null }, orderBy: { receiptDate: 'desc' }, select: { amount: true, receiptDate: true } },
    },
    orderBy: [{ invoiceDate: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
  });

  const jobIds = new Set(jobs.map((job) => job.id));
  const listed: CustomerJobInvoice[] = [];
  let unlinkedDueFils = 0;
  for (const row of invoices) {
    const netFils = decimalToFils(row.subtotal);
    const totalFils = netFils + decimalToFils(row.vatAmount);
    const receiptPaidFils = row.receipts.reduce((sum, receipt) => sum + decimalToFils(receipt.amount), 0);
    const legacyPaid = Boolean(row.paymentJournalEntryId);
    const counted = row.status === 'ISSUED' && Boolean(row.receivableAccountId);
    const { paidFils, openFils } = counted ? invoiceOpenBalance({ totalFils, receiptPaidFils, legacyPaid }) : { paidFils: 0, openFils: 0 };
    const single = row.job ?? row.salesQuery?.job;
    const invoiceJobs = row.jobs.length > 0 ? row.jobs.map((item) => item.job) : single ? [single] : [];
    const shares = shareInvoice(
      { totalFils, netFils, paidFils, openFils },
      invoiceJobs.map((job) => ({ id: job.id, totalFils: totalOf(job)?.totalFils ?? null })),
    ).filter((share) => jobIds.has(share.jobId));
    if (row.customerId === customerId) unlinkedDueFils += openFils - shares.reduce((sum, share) => sum + share.openFils, 0);
    if (shares.length === 0) continue;
    const proforma = row.kind === 'PROFORMA' && row.status === 'DRAFT';
    const receivedOn = legacyPaid ? row.paymentJournal?.entryDate : row.receipts[0]?.receiptDate;
    listed.push({
      id: row.id,
      reference: proforma ? row.proformaNumber ?? row.invoiceNumber : row.invoiceNumber,
      occurredOn: ymd(row.invoiceDate),
      status: invoiceListLabel({ status: row.status, receivableAccountId: row.receivableAccountId, totalFils, receiptPaidFils, legacyPaid, kind: row.kind }),
      counted,
      lastReceivedOn: counted && receivedOn ? ymd(receivedOn) : null,
      href: !input.canOpenInvoices ? null : proforma ? `/sales/proformas/form?id=${encodeURIComponent(row.id)}` : customerInvoiceHref(row.id),
      jobNumbers: invoiceJobs.map((job) => job.jobNumber),
      shares,
    });
  }
  return { canViewTotals: input.canViewTotals, jobs: rows, invoices: listed, unlinkedDueFils };
}
