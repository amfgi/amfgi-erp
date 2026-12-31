import { Prisma, type PrismaClient } from '@prisma/client';

import { addsToParent, familyTotalFils, sumJobMoney, type JobInvoiceShare } from '@/lib/customers/customerJobMoney';
import { INVOICE_SHARE_SELECT, invoiceJobShares, jobValue, LISTED_INVOICE_WHERE } from '@/lib/customers/invoiceJobShares';

export type JobListMoney = {
  /** On a parent job its value with its variations. On a variation only what it adds to the parent. */
  valueFils: number | null;
  /** Null on a variation, which is billed on its parent job, and when this user may not see payments. */
  invoicedFils: number | null;
  dueFils: number | null;
};

export type MoneyJob = {
  id: string;
  customerId: string;
  parentJobId: string | null;
  lpoNumber: string | null;
  lpoValue: Prisma.Decimal | null;
  jobWorkValue: Prisma.Decimal | null;
};

/** Value and due of parent jobs and their variations, by the same rules as the Jobs tab of a customer. */
export async function loadJobFamilyMoney(
  db: Pick<PrismaClient, 'salesInvoice'>,
  input: { companyId: string; jobs: MoneyJob[]; canViewDue: boolean },
): Promise<Map<string, JobListMoney>> {
  const { companyId, jobs } = input;
  const jobById = new Map(jobs.map((job) => [job.id, job]));
  /** Null when the job is billed itself: a parent, or a variation of another customer's job. */
  const billedParent = (job: MoneyJob) => {
    const parent = job.parentJobId ? jobById.get(job.parentJobId) : undefined;
    return parent?.customerId === job.customerId ? parent : null;
  };
  const variationsOf = new Map<string, MoneyJob[]>();
  for (const job of jobs) {
    const parent = billedParent(job);
    if (parent) variationsOf.set(parent.id, [...(variationsOf.get(parent.id) ?? []), job]);
  }

  const shares = new Map<string, JobInvoiceShare[]>();
  if (input.canViewDue && jobs.length > 0) {
    const onJobs = { in: jobs.map((job) => job.id) };
    const invoices = await db.salesInvoice.findMany({
      where: {
        companyId,
        ...LISTED_INVOICE_WHERE,
        OR: [{ jobId: onJobs }, { jobs: { some: { jobId: onJobs } } }, { salesQuery: { job: { id: onJobs } } }],
      },
      select: INVOICE_SHARE_SELECT,
    });
    for (const row of invoices) {
      const invoice = invoiceJobShares(row);
      if (!invoice.counted) continue;
      for (const share of invoice.shares) shares.set(share.jobId, [...(shares.get(share.jobId) ?? []), share]);
    }
  }

  return new Map(jobs.map((job): [string, JobListMoney] => {
    const value = jobValue(job);
    const parent = billedParent(job);
    if (parent) {
      const valueFils = addsToParent(value, jobValue(parent)) ? value.lpoFils : null;
      return [job.id, { valueFils, invoicedFils: null, dueFils: null }];
    }
    const valueFils = familyTotalFils(value, (variationsOf.get(job.id) ?? []).map(jobValue));
    if (!input.canViewDue) return [job.id, { valueFils, invoicedFils: null, dueFils: null }];
    const { invoicedFils, dueFils } = sumJobMoney(valueFils, shares.get(job.id) ?? []);
    return [job.id, { valueFils, invoicedFils, dueFils }];
  }));
}
