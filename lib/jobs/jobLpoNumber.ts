import type { Prisma } from '@prisma/client';

/** What is stored for a typed customer LPO number: trimmed, and nothing when it is blank. */
export function cleanLpoNumber(value: string | null | undefined): string | null {
  return value?.trim() || null;
}

/**
 * After a job's LPO number changed: the sales purchase order the job came from shows the same number, and so do
 * variations that carry a copy of the old one. A variation with a different number keeps its own, because that
 * marks it as extra work with its own value (see addsToParent). When the job had no number, its copies are the
 * variations without a number that have the same LPO value.
 */
export async function followJobLpoNumber(
  tx: Prisma.TransactionClient,
  input: { companyId: string; jobId: string; previous: string | null; next: string | null },
) {
  const { companyId, jobId, previous, next } = input;
  if (previous === next) return;
  await tx.salesQuery.updateMany({ where: { companyId, jobId }, data: { customerLpoNumber: next } });
  if (previous?.trim()) {
    await tx.job.updateMany({ where: { companyId, parentJobId: jobId, lpoNumber: previous }, data: { lpoNumber: next } });
    return;
  }
  const job = await tx.job.findFirst({ where: { id: jobId, companyId }, select: { lpoValue: true } });
  if (!job?.lpoValue) return;
  await tx.job.updateMany({
    where: { companyId, parentJobId: jobId, lpoValue: job.lpoValue, OR: [{ lpoNumber: null }, { lpoNumber: '' }] },
    data: { lpoNumber: next },
  });
}
