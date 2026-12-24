export type JobTotalSource = 'lpo' | 'work';

/** What one invoice puts on one job. On an invoice for several jobs these are that job's share. */
export type JobInvoiceShare = {
  jobId: string;
  totalFils: number;
  /** Before VAT. */
  netFils: number;
  paidFils: number;
  openFils: number;
};

export type JobMoney = {
  invoicedFils: number;
  receivedFils: number;
  dueFils: number;
  /** Job total less what is invoiced, VAT included. Null when the job has no total. */
  toInvoiceFils: number | null;
  /** Invoiced above the job total even before VAT. */
  overInvoicedFils: number;
};

/** What the job is worth: the LPO value, or the job work value when no LPO value is entered. */
export function jobTotal(job: { lpoFils: number; workFils: number }): { totalFils: number; source: JobTotalSource } | null {
  if (job.lpoFils > 0) return { totalFils: job.lpoFils, source: 'lpo' };
  if (job.workFils > 0) return { totalFils: job.workFils, source: 'work' };
  return null;
}

/** Splits an amount by weight. The parts always add up to the amount exactly. */
export function splitFils(amountFils: number, weights: number[]): number[] {
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  if (weights.length === 0 || weightSum <= 0) return weights.map(() => 0);
  let weightSoFar = 0;
  let given = 0;
  return weights.map((weight) => {
    weightSoFar += weight;
    const upTo = Math.round((amountFils * weightSoFar) / weightSum);
    const part = upTo - given;
    given = upTo;
    return part;
  });
}

/**
 * Shares one invoice between its jobs, so money on an invoice for several jobs is counted once.
 * An invoice does not say what each job's part is: it is split by the job totals, or equally when
 * any of the jobs has no total.
 */
export function shareInvoice(
  invoice: { totalFils: number; netFils: number; paidFils: number; openFils: number },
  jobs: Array<{ id: string; totalFils: number | null }>,
): JobInvoiceShare[] {
  const weights = jobs.every((job) => (job.totalFils ?? 0) > 0) ? jobs.map((job) => job.totalFils ?? 0) : jobs.map(() => 1);
  const total = splitFils(invoice.totalFils, weights);
  const net = splitFils(invoice.netFils, weights);
  const paid = splitFils(invoice.paidFils, weights);
  const open = splitFils(invoice.openFils, weights);
  return jobs.map((job, index) => ({
    jobId: job.id,
    totalFils: total[index],
    netFils: net[index],
    paidFils: paid[index],
    openFils: open[index],
  }));
}

export function sumJobMoney(totalFils: number | null, shares: JobInvoiceShare[]): JobMoney {
  const sum = (pick: (share: JobInvoiceShare) => number) => shares.reduce((value, share) => value + pick(share), 0);
  const invoicedFils = sum((share) => share.totalFils);
  return {
    invoicedFils,
    receivedFils: sum((share) => share.paidFils),
    dueFils: sum((share) => share.openFils),
    toInvoiceFils: totalFils == null ? null : Math.max(0, totalFils - invoicedFils),
    // A job total may be entered without VAT, so VAT alone does not make a job over-invoiced.
    overInvoicedFils: totalFils == null ? 0 : Math.max(0, sum((share) => share.netFils) - totalFils),
  };
}
