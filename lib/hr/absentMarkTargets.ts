export const WORKER_SIGNATURE_GROUP_UNASSIGNED = 'No signature group';

export type AttendanceEmployeeType = 'OFFICE_STAFF' | 'HYBRID_STAFF' | 'DRIVER' | 'LABOUR_WORKER';

export type AbsentMarkEmployee = {
  employeeType?: AttendanceEmployeeType | null;
  signatureGroup?: string | null;
};

export type AbsentMarkDraft = {
  employeeId: string;
};

export type AbsentMarkTarget = {
  id: string;
  label: string;
  count: number;
};

const TYPE_LABEL: Record<AttendanceEmployeeType, string> = {
  LABOUR_WORKER: 'Workers',
  DRIVER: 'Drivers',
  HYBRID_STAFF: 'Hybrid staff',
  OFFICE_STAFF: 'Office staff',
};

const TYPE_AFTER_WORKERS: AttendanceEmployeeType[] = ['DRIVER', 'HYBRID_STAFF', 'OFFICE_STAFF'];

export function attendanceEmployeeType(employee: AbsentMarkEmployee | undefined): AttendanceEmployeeType {
  return employee?.employeeType ?? 'LABOUR_WORKER';
}

export function workerSignatureGroupLabel(employee: AbsentMarkEmployee | undefined): string {
  const raw = employee?.signatureGroup?.trim();
  return raw || WORKER_SIGNATURE_GROUP_UNASSIGNED;
}

export function draftMatchesAbsentTarget(
  draft: AbsentMarkDraft,
  employee: AbsentMarkEmployee | undefined,
  targetId: string,
  leaveEmployeeIds: ReadonlySet<string>
): boolean {
  if (leaveEmployeeIds.has(draft.employeeId)) return false;
  if (targetId === 'all') return true;

  const type = attendanceEmployeeType(employee);
  if (targetId === `type:${type}`) return true;
  if (type !== 'LABOUR_WORKER') return false;
  return targetId === `group:${workerSignatureGroupLabel(employee)}`;
}

export function listAbsentMarkTargets(
  drafts: AbsentMarkDraft[],
  employeesById: ReadonlyMap<string, AbsentMarkEmployee>,
  leaveEmployeeIds: ReadonlySet<string>
): AbsentMarkTarget[] {
  const eligible = drafts.filter((draft) => !leaveEmployeeIds.has(draft.employeeId));
  if (eligible.length === 0) return [];

  const typeCounts = new Map<AttendanceEmployeeType, number>();
  const groupCounts = new Map<string, number>();
  for (const draft of eligible) {
    const employee = employeesById.get(draft.employeeId);
    const type = attendanceEmployeeType(employee);
    typeCounts.set(type, (typeCounts.get(type) ?? 0) + 1);
    if (type === 'LABOUR_WORKER') {
      const group = workerSignatureGroupLabel(employee);
      groupCounts.set(group, (groupCounts.get(group) ?? 0) + 1);
    }
  }

  const targets: AbsentMarkTarget[] = [
    { id: 'all', label: 'All employees', count: eligible.length },
  ];

  const workerCount = typeCounts.get('LABOUR_WORKER') ?? 0;
  if (workerCount > 0) {
    targets.push({ id: 'type:LABOUR_WORKER', label: TYPE_LABEL.LABOUR_WORKER, count: workerCount });
    const groups = [...groupCounts.entries()].sort(([left], [right]) => {
      if (left === WORKER_SIGNATURE_GROUP_UNASSIGNED) return 1;
      if (right === WORKER_SIGNATURE_GROUP_UNASSIGNED) return -1;
      return left.localeCompare(right, undefined, { sensitivity: 'base' });
    });
    for (const [group, count] of groups) {
      targets.push({ id: `group:${group}`, label: `Workers · ${group}`, count });
    }
  }

  for (const type of TYPE_AFTER_WORKERS) {
    const count = typeCounts.get(type) ?? 0;
    if (count > 0) targets.push({ id: `type:${type}`, label: TYPE_LABEL[type], count });
  }

  return targets;
}
