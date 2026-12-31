import { Prisma, type PrismaClient } from '@prisma/client';

import {
  addsToParent,
  familyCosts,
  familyTotalFils,
  jobTotal,
  type JobCost,
  type JobInvoiceShare,
  type JobTotalSource,
} from '@/lib/customers/customerJobMoney';
import { customerInvoiceHref } from '@/lib/customers/customerHistoryRules';
import {
  INVOICE_SHARE_SELECT,
  invoiceJobShares,
  JOB_VALUE_SELECT,
  jobValue,
  LISTED_INVOICE_WHERE,
} from '@/lib/customers/invoiceJobShares';
import { invoiceListLabel } from '@/lib/sales/invoicePosting';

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
  /** The job's own value. Null when not entered, or when this user may not see it. */
  valueFils: number | null;
  valueSource: JobTotalSource | null;
  /** On a variation: its value is extra work on top of the parent job. */
  addsToParent: boolean;
  /** The job's value with its variations. On a variation the same as its own value. */
  totalFils: number | null;
  /** The job's own material cost, without its variations. Null when this user may not see it. */
  cost: JobCost | null;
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
  /** The parent jobs it bills. */
  jobNumbers: string[];
  /** Variations an older invoice was made on. Their money counts on the parent job. */
  variationNumbers: string[];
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

/** Material issued less returned on each job, priced from the batches it came from, as in Job profitability. */
async function loadIssuedCosts(db: Db, companyId: string, customerId: string) {
  const rows = await db.$queryRaw<Array<{ jobId: string; issued: number | string | null; made: number | string | null }>>(Prisma.sql`
    SELECT
      job.id AS "jobId",
      SUM(CASE WHEN txn.type::text = 'RETURN' THEN -1 ELSE 1 END * COALESCE(used.total, txn."totalCost", 0)) AS issued,
      SUM(CASE WHEN txn.type::text = 'RETURN' THEN -1 ELSE 1 END * COALESCE(used.made, 0)) AS made
    FROM "Transaction" txn
    JOIN "Job" job ON job.id = txn."jobId"
    LEFT JOIN LATERAL (
      SELECT
        SUM(link."costAmount") AS total,
        SUM(link."costAmount") FILTER (WHERE EXISTS (
          SELECT 1
          FROM "ProductionStockPosting" posting
          JOIN "JobItem" item ON item.id = posting."jobItemId"
          JOIN "Job" maker ON maker.id = item."jobId"
          WHERE posting."stockBatchId" = link."batchId"
            AND posting.status::text = 'POSTED'
            AND COALESCE(maker."parentJobId", maker.id) = COALESCE(job."parentJobId", job.id)
        )) AS made
      FROM "TransactionBatch" link
      WHERE link."transactionId" = txn.id
    ) used ON TRUE
    WHERE txn."companyId" = ${companyId}
      AND job."customerId" = ${customerId}
      AND txn.type::text IN ('STOCK_OUT', 'RETURN')
    GROUP BY job.id
  `);
  return new Map(rows.map((row) => [
    row.jobId,
    { issuedFils: Math.round(Number(row.issued ?? 0) * 100), madeFils: Math.round(Number(row.made ?? 0) * 100) },
  ]));
}

function ymd(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/** Every job and variation of one customer, with their value, material cost, and the invoices on the parent jobs. */
export async function loadCustomerJobs(
  db: Db,
  input: { companyId: string; customerId: string; canViewTotals: boolean; canViewCosts: boolean; canViewMoney: boolean; canOpenInvoices: boolean },
): Promise<CustomerJobsData> {
  const { companyId, customerId } = input;
  const jobs = await db.job.findMany({
    where: { customerId, companyId },
    select: {
      ...JOB_VALUE_SELECT,
      jobNumber: true,
      parentJobId: true,
      projectName: true,
      description: true,
      site: true,
      status: true,
      startDate: true,
      endDate: true,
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
  const jobById = new Map(jobs.map((job) => [job.id, job]));
  /** The parent job, or the job itself when its parent belongs to another customer. */
  const rootIdOf = (job: { id: string; parentJobId: string | null }) =>
    job.parentJobId && jobById.has(job.parentJobId) ? job.parentJobId : job.id;
  const families = new Map<string, typeof jobs>();
  for (const job of jobs) {
    const rootId = rootIdOf(job);
    families.set(rootId, [...(families.get(rootId) ?? []), job]);
  }
  const costs = new Map<string, JobCost>();
  if (input.canViewCosts) {
    const issued = await loadIssuedCosts(db, companyId, customerId);
    for (const family of families.values()) {
      const none = { issuedFils: 0, madeFils: 0 };
      for (const [jobId, cost] of familyCosts(family.map((job) => ({ jobId: job.id, ...(issued.get(job.id) ?? none) })))) {
        costs.set(jobId, cost);
      }
    }
  }
  const rows = jobs.map(({ lpoValue, jobWorkValue, executionProgressPercent, ...job }): CustomerJobRow => {
    const value = jobValue({ lpoValue, jobWorkValue, lpoNumber: job.lpoNumber });
    const own = input.canViewTotals ? jobTotal(value) : null;
    const root = jobById.get(rootIdOf(job))!;
    const isRoot = root.id === job.id;
    const variations = isRoot ? (families.get(job.id) ?? []).filter((item) => item.id !== job.id) : [];
    return {
      ...job,
      progressPercent: Number(executionProgressPercent),
      valueFils: own?.totalFils ?? null,
      valueSource: own?.source ?? null,
      addsToParent: input.canViewTotals && !isRoot && addsToParent(value, jobValue(root)),
      totalFils: input.canViewTotals ? familyTotalFils(value, variations.map(jobValue)) : null,
      cost: costs.get(job.id) ?? null,
    };
  });
  if (!input.canViewMoney) return { canViewTotals: input.canViewTotals, jobs: rows, invoices: null, unlinkedDueFils: 0 };

  const invoices = await db.salesInvoice.findMany({
    where: {
      companyId,
      ...LISTED_INVOICE_WHERE,
      OR: [
        { customerId },
        { job: { customerId } },
        { jobs: { some: { job: { customerId } } } },
      ],
    },
    select: {
      ...INVOICE_SHARE_SELECT,
      id: true,
      customerId: true,
      invoiceNumber: true,
      proformaNumber: true,
      kind: true,
      invoiceDate: true,
      paymentJournal: { select: { entryDate: true } },
    },
    orderBy: [{ invoiceDate: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
  });

  const jobIds = new Set(jobs.map((job) => job.id));
  const listed: CustomerJobInvoice[] = [];
  let unlinkedDueFils = 0;
  for (const row of invoices) {
    const { totalFils, receiptPaidFils, legacyPaid, counted, openFils, invoiceJobs, billed, ...money } = invoiceJobShares(row);
    const shares = money.shares.filter((share) => jobIds.has(share.jobId));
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
      jobNumbers: [...billed.values()].map((job) => job.jobNumber),
      variationNumbers: invoiceJobs.filter((job) => !billed.has(job.id)).map((job) => job.jobNumber),
      shares,
    });
  }
  return { canViewTotals: input.canViewTotals, jobs: rows, invoices: listed, unlinkedDueFils };
}
