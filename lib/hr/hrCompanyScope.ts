/** Pure helpers for HR multi-company scoping (safe to unit-test without auth). */

/** Prisma `where` fragment for one or many company ids. */
export function companyIdWhere(
  companyIds: string[]
): { companyId: string } | { companyId: { in: string[] } } {
  if (companyIds.length === 1) return { companyId: companyIds[0] };
  return { companyId: { in: companyIds } };
}

export function isCompanyAccessible(companyId: string, companyIds: string[]): boolean {
  return companyIds.includes(companyId);
}

/** Resolve create/write company: body/query companyId, else active company if still accessible. */
export function resolveHrWriteCompanyId(input: {
  requestedCompanyId?: string | null;
  activeCompanyId?: string | null;
}): string | null {
  const requested = input.requestedCompanyId?.trim() || null;
  if (requested) return requested;
  const active = input.activeCompanyId?.trim() || null;
  return active;
}

export type HrCompanyScope =
  | { ok: true; companyIds: string[]; companyId: string | null }
  | { ok: false; reason: 'forbidden' | 'company_mismatch' | 'company_required' };

/**
 * Companies one HR request may touch. The company chosen in the sidebar
 * (`activeCompanyId`) always decides. Only the super-admin "All companies" view,
 * which has no active company, can span companies or name one in the request.
 */
export function resolveHrCompanyScope(input: {
  accessibleCompanyIds: string[];
  activeCompanyId?: string | null;
  requestedCompanyId?: string | null;
  requireCompanyId?: boolean;
}): HrCompanyScope {
  const accessible = input.accessibleCompanyIds;
  const requested = input.requestedCompanyId?.trim() || null;
  const active = input.activeCompanyId?.trim() || null;

  if (active && requested && requested !== active) return { ok: false, reason: 'company_mismatch' };

  const companyId = active ?? requested;
  if (companyId) {
    if (!accessible.includes(companyId)) return { ok: false, reason: 'forbidden' };
    return { ok: true, companyIds: [companyId], companyId };
  }
  if (accessible.length === 0) return { ok: false, reason: 'forbidden' };
  if (input.requireCompanyId) return { ok: false, reason: 'company_required' };
  return { ok: true, companyIds: accessible, companyId: accessible.length === 1 ? accessible[0] : null };
}
