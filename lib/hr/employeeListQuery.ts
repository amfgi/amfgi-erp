import type { Employee, EmployeeStatus, Prisma, PrismaClient } from '@prisma/client';

import { isTemporaryEmploymentType } from '@/lib/hr/employeeCodeSettings';
import { employeeTypeFromProfileExtension } from '@/lib/hr/employeeTypeSettings';
import { parseWorkforceProfile } from '@/lib/hr/workforceProfile';

export type EmployeeListFilterParams = {
  q?: string | null;
  status?: string | null;
  employeeType?: string | null;
  portal?: string | null;
  compensation?: string | null;
  designation?: string | null;
  department?: string | null;
  employmentType?: string | null;
  signatureGroup?: string | null;
  visaHolding?: string | null;
  expertise?: string | null;
};

export type EmployeeDirectoryFilterParams = {
  q?: string;
  status?: string;
  employeeType?: string;
  portal?: string;
  compensation?: string;
  designation?: string;
  department?: string;
  employmentType?: string;
  signatureGroup?: string;
  visaHolding?: string;
  expertise?: string;
  companyId?: string;
};

type EmploymentStringField = 'designation' | 'department' | 'employmentType' | 'signatureGroup';

export function parseEmployeeFilterValues(value?: string | null): string[] {
  if (!value?.trim() || value.trim() === 'ALL') return [];
  return [...new Set(value.split(',').map((part) => part.trim()).filter(Boolean))];
}

export function serializeEmployeeFilterValues(values?: string[] | null): string | undefined {
  if (!values?.length) return undefined;
  return values.join(',');
}

function appendAndClause(where: Prisma.EmployeeWhereInput, clause: Prisma.EmployeeWhereInput) {
  const andClauses = Array.isArray(where.AND) ? [...where.AND] : where.AND ? [where.AND] : [];
  andClauses.push(clause);
  where.AND = andClauses;
}

function applyOptionalEmploymentField(
  where: Prisma.EmployeeWhereInput,
  field: EmploymentStringField,
  value?: string | null
) {
  const values = parseEmployeeFilterValues(value);
  if (values.length === 0) return;

  const wantsNone = values.includes('__none__');
  const names = values.filter((v) => v !== '__none__');
  const clauses: Prisma.EmployeeWhereInput[] = [];

  if (wantsNone) {
    clauses.push({ OR: [{ [field]: null }, { [field]: '' }] });
  }
  if (names.length === 1) {
    clauses.push({ [field]: names[0] });
  } else if (names.length > 1) {
    clauses.push({ [field]: { in: names } });
  }

  if (clauses.length === 1) {
    appendAndClause(where, clauses[0]);
  } else if (clauses.length > 1) {
    appendAndClause(where, { OR: clauses });
  }
}

export function buildEmployeeListWhere(
  companyId: string | string[],
  filters: EmployeeListFilterParams
): Prisma.EmployeeWhereInput {
  const where: Prisma.EmployeeWhereInput =
    typeof companyId === 'string'
      ? { companyId }
      : companyId.length === 1
        ? { companyId: companyId[0] }
        : { companyId: { in: companyId } };
  const statuses = parseEmployeeFilterValues(filters.status);
  const portals = parseEmployeeFilterValues(filters.portal);
  const q = filters.q?.trim();

  if (statuses.length === 1) {
    where.status = statuses[0] as EmployeeStatus;
  } else if (statuses.length > 1) {
    where.status = { in: statuses as EmployeeStatus[] };
  }

  if (portals.length === 1) {
    where.portalEnabled = portals[0] === 'enabled';
  } else if (portals.length === 2 && portals.includes('enabled') && portals.includes('disabled')) {
    // Both selected = no portal filter
  } else if (portals.includes('enabled')) {
    where.portalEnabled = true;
  } else if (portals.includes('disabled')) {
    where.portalEnabled = false;
  }

  if (q) {
    where.OR = [
      { fullName: { contains: q, mode: 'insensitive' } },
      { employeeCode: { contains: q, mode: 'insensitive' } },
      { email: { contains: q, mode: 'insensitive' } },
      { phone: { contains: q, mode: 'insensitive' } },
    ];
  }

  applyOptionalEmploymentField(where, 'designation', filters.designation);
  applyOptionalEmploymentField(where, 'department', filters.department);
  applyOptionalEmploymentField(where, 'employmentType', filters.employmentType);
  applyOptionalEmploymentField(where, 'signatureGroup', filters.signatureGroup);

  const compensationValues = parseEmployeeFilterValues(filters.compensation);
  if (compensationValues.length === 1) {
    if (compensationValues[0] === 'set') {
      appendAndClause(where, { compensations: { some: {} } });
    } else if (compensationValues[0] === 'not_set') {
      appendAndClause(where, { compensations: { none: {} } });
    }
  }

  return where;
}

export function filterEmployeesByWorkforceType<T extends { profileExtension: unknown }>(
  rows: T[],
  employeeType: string | null | undefined
): T[] {
  const values = parseEmployeeFilterValues(employeeType);
  if (values.length === 0) return rows;

  const wantsNone = values.includes('__none__');
  const types = values.filter((v) => v !== '__none__');

  return rows.filter((employee) => {
    const type = employeeTypeFromProfileExtension(employee.profileExtension);
    const isNone = !type || type.trim() === '';
    if (isNone) return wantsNone;
    if (types.length === 0) return false;
    return types.includes(type);
  });
}

export function filterEmployeesByWorkforceFilters<T extends { profileExtension: unknown }>(
  rows: T[],
  filters: Pick<EmployeeListFilterParams, 'employeeType' | 'visaHolding' | 'expertise'>
): T[] {
  let result = rows;
  if (filters.employeeType && filters.employeeType !== 'ALL') {
    result = filterEmployeesByWorkforceType(result, filters.employeeType);
  }

  const visaValues = parseEmployeeFilterValues(filters.visaHolding);
  if (visaValues.length > 0) {
    result = result.filter((employee) => {
      const holding = parseWorkforceProfile(employee.profileExtension).visaHolding;
      return visaValues.includes(holding);
    });
  }

  const expertiseValues = parseEmployeeFilterValues(filters.expertise).map((v) => v.toLowerCase());
  if (expertiseValues.length > 0) {
    result = result.filter((employee) => {
      const expertises = parseWorkforceProfile(employee.profileExtension).expertises;
      return expertises.some((name) => expertiseValues.includes(name.toLowerCase()));
    });
  }

  return result;
}

export function employeeSortLabel(
  employee: Pick<Employee, 'fullName'> & { preferredName?: string | null }
): string {
  return (employee.preferredName?.trim() || employee.fullName).trim();
}

export function compareEmployeesBySortLabel(
  a: Pick<Employee, 'fullName'> & { preferredName?: string | null },
  b: Pick<Employee, 'fullName'> & { preferredName?: string | null }
): number {
  return employeeSortLabel(a).localeCompare(employeeSortLabel(b), undefined, { sensitivity: 'base' });
}

export function sortEmployeesByName<T extends Pick<Employee, 'fullName'> & { preferredName?: string | null }>(
  rows: T[]
): T[] {
  return [...rows].sort(compareEmployeesBySortLabel);
}

type EmployeeCodeSerialSource = Pick<Employee, 'fullName'> & {
  preferredName?: string | null;
  employeeCode?: string | null;
  employmentType?: string | null;
};

/** Trailing digits are the shared serial. The text before them is the prefix. */
export function employeeCodeSerialParts(code: string | null | undefined): {
  sequence: number | null;
  prefix: string;
} {
  const trimmed = String(code ?? '').trim();
  const match = /^(.*?)(\d+)$/.exec(trimmed);
  if (!match) return { sequence: null, prefix: trimmed };
  const sequence = Number(match[2]);
  if (!Number.isFinite(sequence)) return { sequence: null, prefix: trimmed };
  return { sequence, prefix: match[1] };
}

/** Number first, then prefix, then name. Codes with no trailing number sort last. */
export function compareEmployeesByCodeSerial(a: EmployeeCodeSerialSource, b: EmployeeCodeSerialSource): number {
  const aParts = employeeCodeSerialParts(a.employeeCode);
  const bParts = employeeCodeSerialParts(b.employeeCode);
  if (aParts.sequence === null || bParts.sequence === null) {
    if (aParts.sequence === null && bParts.sequence === null) {
      const prefixCmp = aParts.prefix.localeCompare(bParts.prefix, undefined, { sensitivity: 'base' });
      if (prefixCmp !== 0) return prefixCmp;
      return compareEmployeesBySortLabel(a, b);
    }
    return aParts.sequence === null ? 1 : -1;
  }
  if (aParts.sequence !== bParts.sequence) return aParts.sequence - bParts.sequence;
  const prefixCmp = aParts.prefix.localeCompare(bParts.prefix, undefined, { sensitivity: 'base' });
  if (prefixCmp !== 0) return prefixCmp;
  return compareEmployeesBySortLabel(a, b);
}

export function sortEmployeesByCodeSerial<T extends EmployeeCodeSerialSource>(rows: T[]): T[] {
  return [...rows].sort(compareEmployeesByCodeSerial);
}

type EmployeeCompanyNameSource = {
  company?: { name?: string | null } | null;
};

/** Blank company names sort after named companies. Named companies are A–Z. */
export function compareEmployeesByCompanyName(a: EmployeeCompanyNameSource, b: EmployeeCompanyNameSource): number {
  const aName = a.company?.name?.trim() ?? '';
  const bName = b.company?.name?.trim() ?? '';
  if (!aName || !bName) {
    if (!aName && !bName) return 0;
    return aName ? -1 : 1;
  }
  return aName.localeCompare(bName, undefined, { sensitivity: 'base' });
}

/** Regular employees before Temporary. Missing employment type stays with the regular list. */
export function compareEmployeesByTemporaryLast(
  a: { employmentType?: string | null },
  b: { employmentType?: string | null }
): number {
  const aTemporary = isTemporaryEmploymentType(a.employmentType) ? 1 : 0;
  const bTemporary = isTemporaryEmploymentType(b.employmentType) ? 1 : 0;
  return aTemporary - bTemporary;
}

/** Company name, then regular employees, then that company's temporary employees, then code serial. */
export function sortEmployeesByCompanyThenCode<
  T extends EmployeeCodeSerialSource & EmployeeCompanyNameSource,
>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const companyCmp = compareEmployeesByCompanyName(a, b);
    if (companyCmp !== 0) return companyCmp;
    const temporaryCmp = compareEmployeesByTemporaryLast(a, b);
    if (temporaryCmp !== 0) return temporaryCmp;
    return compareEmployeesByCodeSerial(a, b);
  });
}

export function readEmployeeDirectoryFiltersFromSearchParams(
  searchParams: URLSearchParams
): EmployeeListFilterParams {
  return {
    q: searchParams.get('q') ?? undefined,
    status: searchParams.get('status'),
    employeeType: searchParams.get('employeeType'),
    portal: searchParams.get('portal'),
    compensation: searchParams.get('compensation'),
    designation: searchParams.get('designation'),
    department: searchParams.get('department'),
    employmentType: searchParams.get('employmentType'),
    signatureGroup: searchParams.get('signatureGroup'),
    visaHolding: searchParams.get('visaHolding'),
    expertise: searchParams.get('expertise'),
  };
}

export function appendEmployeeDirectorySearchParams(
  search: URLSearchParams,
  params?: EmployeeDirectoryFilterParams | null
) {
  if (!params) return;
  if (params.q?.trim()) search.set('q', params.q.trim());

  const setFilter = (key: string, value?: string) => {
    if (value?.trim() && value.trim() !== 'ALL') search.set(key, value.trim());
  };

  setFilter('status', params.status);
  setFilter('employeeType', params.employeeType);
  setFilter('portal', params.portal);
  setFilter('compensation', params.compensation);
  setFilter('designation', params.designation);
  setFilter('department', params.department);
  setFilter('employmentType', params.employmentType);
  setFilter('signatureGroup', params.signatureGroup);
  setFilter('visaHolding', params.visaHolding);
  setFilter('expertise', params.expertise);
  if (params.companyId?.trim()) search.set('companyId', params.companyId.trim());
}

export function directoryFilterValueToArray(value?: string | null): string[] {
  return parseEmployeeFilterValues(value);
}

export function directoryFilterArrayToValue(values: string[]): string | undefined {
  return serializeEmployeeFilterValues(values);
}

export function hasEmployeeDirectoryFilters(filters: EmployeeDirectoryFilterParams): boolean {
  return Boolean(
    filters.q?.trim() ||
      parseEmployeeFilterValues(filters.status).length > 0 ||
      parseEmployeeFilterValues(filters.employeeType).length > 0 ||
      parseEmployeeFilterValues(filters.portal).length > 0 ||
      parseEmployeeFilterValues(filters.compensation).length > 0 ||
      parseEmployeeFilterValues(filters.designation).length > 0 ||
      parseEmployeeFilterValues(filters.department).length > 0 ||
      parseEmployeeFilterValues(filters.employmentType).length > 0 ||
      parseEmployeeFilterValues(filters.signatureGroup).length > 0 ||
      parseEmployeeFilterValues(filters.visaHolding).length > 0 ||
      parseEmployeeFilterValues(filters.expertise).length > 0 ||
      Boolean(filters.companyId?.trim())
  );
}

export type EmployeeDirectoryStats = {
  active: number;
  onLeave: number;
  portalEnabled: number;
};

export function computeEmployeeDirectoryStats<
  T extends { status: EmployeeStatus; portalEnabled: boolean },
>(rows: T[]): EmployeeDirectoryStats {
  let active = 0;
  let onLeave = 0;
  let portalEnabled = 0;
  for (const row of rows) {
    if (row.status === 'ACTIVE') active += 1;
    if (row.status === 'ON_LEAVE') onLeave += 1;
    if (row.portalEnabled) portalEnabled += 1;
  }
  return { active, onLeave, portalEnabled };
}

export async function countEmployeeDirectoryStats(
  db: PrismaClient,
  where: Prisma.EmployeeWhereInput
): Promise<EmployeeDirectoryStats> {
  const [statusGroups, portalEnabled] = await Promise.all([
    db.employee.groupBy({
      by: ['status'],
      where,
      _count: { _all: true },
    }),
    db.employee.count({
      where: {
        AND: [where, { portalEnabled: true }],
      },
    }),
  ]);

  const countByStatus = new Map(statusGroups.map((group) => [group.status, group._count._all]));
  return {
    active: countByStatus.get('ACTIVE') ?? 0,
    onLeave: countByStatus.get('ON_LEAVE') ?? 0,
    portalEnabled,
  };
}
