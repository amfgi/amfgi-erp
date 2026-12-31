import type { Prisma, PrismaClient } from '@prisma/client';

/** Jobs API scope: one row per parent job, with its variations on it. */
export const JOB_FAMILY_SCOPE = 'PARENT_WITH_VARIATIONS';

/** Parent jobs that match the filter themselves or have a variation that does. */
export function jobFamilyWhere(companyId: string, filter: Prisma.JobWhereInput): Prisma.JobWhereInput {
  return {
    companyId,
    parentJobId: null,
    OR: [filter, { variations: { some: filter } }],
  };
}

/** Ids of the jobs in these families that match the filter themselves. */
export async function loadMatchingFamilyJobIds(
  prisma: Pick<PrismaClient, 'job'>,
  filter: Prisma.JobWhereInput,
  parentIds: string[],
): Promise<Set<string>> {
  if (parentIds.length === 0) return new Set();
  const rows = await prisma.job.findMany({
    where: { AND: [filter, { OR: [{ id: { in: parentIds } }, { parentJobId: { in: parentIds } }] }] },
    select: { id: true },
  });
  return new Set(rows.map((row) => row.id));
}

type FamilyJob = { id: string; jobNumber: string; parentJobId: string | null };

/** Puts the variations on their parent job in number order, and marks which jobs match the filter. */
export function groupJobFamilies<P extends FamilyJob, V extends FamilyJob>(
  parents: P[],
  variations: V[],
  matchingIds: Set<string>,
) {
  const byParentId = new Map<string, V[]>();
  for (const variation of variations) {
    if (!variation.parentJobId) continue;
    const list = byParentId.get(variation.parentJobId);
    if (list) list.push(variation);
    else byParentId.set(variation.parentJobId, [variation]);
  }

  return parents.map((parent) => {
    const own = (byParentId.get(parent.id) ?? []).sort((a, b) =>
      a.jobNumber.localeCompare(b.jobNumber, undefined, { numeric: true }),
    );
    return {
      ...parent,
      matchesFilter: matchingIds.has(parent.id),
      variationCount: own.length,
      variations: own.map((variation) => ({
        ...variation,
        parentJobNumber: parent.jobNumber,
        matchesFilter: matchingIds.has(variation.id),
      })),
    };
  });
}
