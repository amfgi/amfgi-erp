import { auth } from '@/auth';
import { prisma } from '@/lib/db/prisma';
import type { Permission } from '@/lib/permissions';
import { errorResponse } from '@/lib/utils/apiResponse';
import type { Session } from 'next-auth';

import type { AppSession, AppSessionUser } from '@/lib/hr/requireCompanySession';
import { hasPerm, requirePerm } from '@/lib/hr/requireCompanySession';
import {
  companyIdWhere,
  isCompanyAccessible,
  resolveHrCompanyScope,
  resolveHrWriteCompanyId,
} from '@/lib/hr/hrCompanyScope';

export type { AppSession, AppSessionUser };
export { hasPerm, requirePerm, companyIdWhere, isCompanyAccessible, resolveHrWriteCompanyId };

export type HrSessionOk = {
  ok: true;
  session: AppSession;
  /** Companies where the user has the required permission (only the active one, when set). */
  companyIds: string[];
  /**
   * Single company when `requireCompanyId` was true or a valid filter was applied.
   * Null when listing across multiple accessible companies.
   */
  companyId: string | null;
};

export type HrSessionErr = {
  ok: false;
  response: ReturnType<typeof errorResponse>;
};

export type RequireHrSessionOptions = {
  /** Permission that scopes which companies are visible/writable. */
  permission: Permission;
  /** Company sent in the query/body; must match the active company when one is set. */
  companyId?: string | null;
  /** When true, a single accessible companyId is required (creates, schedule-by-date). */
  requireCompanyId?: boolean;
};

/**
 * Companies where the user has `permission` via roles or extra permissions.
 * Super-admins get every company id.
 */
export async function getHrAccessibleCompanyIds(
  user: AppSessionUser,
  permission: Permission
): Promise<string[]> {
  if (user.isSuperAdmin) {
    const rows = await prisma.company.findMany({ select: { id: true } });
    return rows.map((r) => r.id);
  }

  const [accesses, extras] = await Promise.all([
    prisma.userCompanyAccess.findMany({
      where: { userId: user.id },
      include: { role: { select: { permissions: true } } },
    }),
    prisma.userCompanyExtraPermission.findMany({
      where: { userId: user.id },
      select: { companyId: true, permissions: true },
    }),
  ]);

  const byCompany = new Map<string, Set<string>>();
  for (const access of accesses) {
    const perms = (access.role.permissions as string[] | null) ?? [];
    let set = byCompany.get(access.companyId);
    if (!set) {
      set = new Set();
      byCompany.set(access.companyId, set);
    }
    for (const p of perms) set.add(p);
  }
  for (const extra of extras) {
    const set = byCompany.get(extra.companyId);
    if (!set) continue;
    const perms = Array.isArray(extra.permissions) ? extra.permissions : [];
    for (const p of perms) {
      if (typeof p === 'string') set.add(p);
    }
  }

  const result: string[] = [];
  for (const [companyId, perms] of byCompany) {
    if (perms.has(permission)) result.push(companyId);
  }
  return result;
}

/** The companies in scope for a user, or the error to send back. The sidebar company decides (see `resolveHrCompanyScope`). */
export function hrCompanyScopeOrError(
  user: AppSessionUser,
  accessibleCompanyIds: string[],
  requestedCompanyId?: string | null,
  requireCompanyId?: boolean
): { ok: true; companyIds: string[]; companyId: string | null } | HrSessionErr {
  const scope = resolveHrCompanyScope({
    accessibleCompanyIds,
    activeCompanyId: user.activeCompanyId,
    requestedCompanyId,
    requireCompanyId,
  });
  if (!scope.ok) {
    if (scope.reason === 'company_mismatch') {
      return {
        ok: false,
        response: errorResponse('The company in the sidebar has changed. Refresh this page.', 409),
      };
    }
    if (scope.reason === 'company_required') {
      return { ok: false, response: errorResponse('companyId is required', 400) };
    }
    return { ok: false, response: errorResponse('Forbidden', 403) };
  }
  return scope;
}

/**
 * Auth + HR company scope. Data is limited to the company chosen in the sidebar
 * (`activeCompanyId`), and the user must have `permission` there. Without an
 * active company (super-admin "All companies"), every accessible company is in scope.
 */
export async function requireHrSession(
  options: RequireHrSessionOptions
): Promise<HrSessionOk | HrSessionErr> {
  const session = (await auth()) as Session | null;
  if (!session?.user) {
    return { ok: false, response: errorResponse('Unauthorized', 401) };
  }

  const scope = hrCompanyScopeOrError(
    session.user,
    await getHrAccessibleCompanyIds(session.user, options.permission),
    options.companyId,
    options.requireCompanyId
  );
  if (!scope.ok) return scope;

  return { ok: true, session, companyIds: scope.companyIds, companyId: scope.companyId };
}
