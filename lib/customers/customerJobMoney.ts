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

export type JobValue = {
  lpoFils: number;
  workFils: number;
  lpoNumber: string | null;
};

/**
 * Whether a variation's value is extra money on top of its parent job.
 * Only an LPO value is: a job work value says what a part of the job is worth. A variation used to start as a
 * copy of its parent, so the same value on the same LPO is the parent's own money.
 */
export function addsToParent(variation: JobValue, parent: JobValue): boolean {
  if (variation.lpoFils <= 0) return false;
  return variation.lpoFils !== parent.lpoFils || (variation.lpoNumber ?? '').trim() !== (parent.lpoNumber ?? '').trim();
}

/** What a parent job is worth with its variations. Null when no job in the family has a value. */
export function familyTotalFils(parent: JobValue, variations: JobValue[]): number | null {
  const own = jobTotal(parent)?.totalFils ?? 0;
  const extra = variations.filter((variation) => addsToParent(variation, parent)).reduce((sum, variation) => sum + variation.lpoFils, 0);
  return own + extra > 0 ? own + extra : null;
}

export type JobCost = {
  costFils: number;
  /** Items made on the same job, left out because the material they were made from is already in the cost. */
  madeFils: number;
};

/**
 * Whether items made on a job family (a parent job and its variations) and then delivered to it are left out of
 * its cost. They are while other material was issued to the family: that material is the cost of the item.
 */
export function leavesMadeItemsOut(rows: Array<{ issuedFils: number; madeFils: number }>): boolean {
  return rows.reduce((sum, row) => sum + row.issuedFils - row.madeFils, 0) > 0;
}

/** Material cost of each job in a family, without the items made on it (see leavesMadeItemsOut). */
export function familyCosts(rows: Array<{ jobId: string; issuedFils: number; madeFils: number }>): Map<string, JobCost> {
  const leaveOut = leavesMadeItemsOut(rows);
  return new Map(rows.map((row) => [
    row.jobId,
    leaveOut
      ? { costFils: row.issuedFils - row.madeFils, madeFils: row.madeFils }
      : { costFils: row.issuedFils, madeFils: 0 },
  ]));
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
