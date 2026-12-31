import type { Prisma } from '@prisma/client';

export const JOB_LIST_SORTS = [
  { id: 'NEWEST', label: 'Newest first' },
  { id: 'JOB_NUMBER', label: 'Job number' },
  { id: 'CUSTOMER', label: 'Customer' },
  { id: 'START_DATE', label: 'Start date' },
] as const;

export type JobListSort = (typeof JOB_LIST_SORTS)[number]['id'];

export const DEFAULT_JOB_LIST_SORT: JobListSort = 'NEWEST';

export function parseJobListSort(value: unknown): JobListSort {
  return JOB_LIST_SORTS.find((sort) => sort.id === value)?.id ?? DEFAULT_JOB_LIST_SORT;
}

/** The job number comes last on each, so jobs do not move between pages. */
export function jobListOrderBy(sort: JobListSort): Prisma.JobOrderByWithRelationInput[] {
  switch (sort) {
    case 'JOB_NUMBER':
      return [{ jobNumber: 'asc' }];
    case 'CUSTOMER':
      return [{ customer: { name: 'asc' } }, { jobNumber: 'asc' }];
    case 'START_DATE':
      return [{ startDate: { sort: 'asc', nulls: 'last' } }, { jobNumber: 'asc' }];
    default:
      return [{ createdAt: 'desc' }, { jobNumber: 'asc' }];
  }
}
