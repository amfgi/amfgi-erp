import { refreshEmployeeLedgers } from '@/lib/accounting/refreshEmployeeLedgers';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { publishLiveUpdate } from '@/lib/live-updates/server';
import { provisionEmployeeUser } from '@/lib/hr/provisionEmployeeUser';
import {
  checkEmployeeEmailUserConflict,
  employeeEmailConflictStatus,
} from '@/lib/hr/employeeEmailUserConflict';
import {
  checkEmployeeDeleteEligibility,
  formatEmployeeDeleteBlockMessage,
} from '@/lib/hr/checkEmployeeDeleteEligibility';
import { P } from '@/lib/permissions';
import {
  companyIdWhere,
  getHrAccessibleCompanyIds,
  requireHrSession,
} from '@/lib/hr/requireHrSession';
import { successResponse, errorResponse } from '@/lib/utils/apiResponse';
import { deleteFromDrive } from '@/lib/utils/googleDrive';
import { mergeProfileExtensionForStatusChange } from '@/lib/hr/employeeLeavePeriod';
import {
  assertCanPatchEmployeeAccountFields,
  canHrAccountAccessCreate,
  canHrAccountAccessView,
  employeePatchTouchesAccountFields,
} from '@/lib/hr/accountAccessPermissions';
import { parseNationalityInput } from '@/lib/hr/countryNames';
import {
  loadEmployeeCodeSettings,
  lockEmployeeCodeAllocation,
  resolveEmployeeCodeForTypeChange,
  syncPayRunEmployeeCode,
} from '@/lib/hr/allocateEmployeeCode';
import { codeSettingsForEmploymentType, parseEmployeeCode } from '@/lib/hr/employeeCodeSettings';
import { z } from 'zod';

/** Empty string or explicit null clears email; valid strings must be emails. */
const employeeEmailField = z
  .union([z.string().email(), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === '' || v == null ? null : v));

const PatchSchema = z.object({
  employeeCode: z.string().min(1).max(80).optional(),
  fullName: z.string().min(1).max(200).optional(),
  preferredName: z.string().max(200).optional().nullable(),
  email: employeeEmailField,
  phone: z.string().max(50).optional().nullable(),
  nationality: z.string().max(100).optional().nullable(),
  dateOfBirth: z.string().optional().nullable(),
  gender: z.string().max(20).optional().nullable(),
  designation: z.string().max(120).optional().nullable(),
  department: z.string().max(120).optional().nullable(),
  employmentType: z.string().max(80).optional().nullable(),
  signatureGroup: z.string().max(120).optional().nullable(),
  hireDate: z.string().optional().nullable(),
  terminationDate: z.string().optional().nullable(),
  status: z.enum(['ACTIVE', 'ON_LEAVE', 'SUSPENDED', 'EXITED']).optional(),
  emergencyContactName: z.string().max(200).optional().nullable(),
  emergencyContactPhone: z.string().max(50).optional().nullable(),
  bloodGroup: z.string().max(10).optional().nullable(),
  photoUrl: z.string().max(2000).optional().nullable(),
  portalEnabled: z.boolean().optional(),
  adminNotes: z.string().max(20000).optional().nullable(),
  profileExtension: z.unknown().optional().nullable(),
  /** When false, skip creating/linking `User` even if email is set */
  provisionLogin: z.boolean().optional(),
  /** When true, run login provisioning using the employee’s current email (after update) */
  provisionNow: z.boolean().optional(),
});

function patchHasNonAccountEmployeeFields(d: z.infer<typeof PatchSchema>): boolean {
  const accountKeys = new Set(['portalEnabled', 'provisionNow', 'provisionLogin']);
  return Object.entries(d).some(([key, value]) => value !== undefined && !accountKeys.has(key));
}

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireHrSession({ permission: P.HR_EMPLOYEE_VIEW });
  if (!ctx.ok) return ctx.response;
  const { companyIds } = ctx;
  const { id } = await params;

  const emp = await prisma.employee.findFirst({
    where: { id, ...companyIdWhere(companyIds) },
    include: {
      company: { select: { id: true, name: true, slug: true } },
      visaPeriods: { orderBy: { endDate: 'desc' } },
      documents: {
        include: {
          documentType: { select: { id: true, name: true, slug: true } },
          visaPeriod: { select: { id: true, label: true } },
        },
        orderBy: { expiryDate: 'asc' },
      },
      userLink: { select: { id: true, email: true, name: true } },
    },
  });
  if (!emp) return errorResponse('Not found', 404);
  return successResponse(emp);
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const viewCtx = await requireHrSession({ permission: P.HR_EMPLOYEE_VIEW });
    if (!viewCtx.ok) return viewCtx.response;
    const { session, companyIds: viewCompanyIds } = viewCtx;
    const { id } = await params;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return errorResponse('Invalid JSON body', 400);
    }
    const parsed = PatchSchema.safeParse(body);
    if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message ?? 'Validation error', 422);
    const d = parsed.data;

    const touchesEmployee = patchHasNonAccountEmployeeFields(d);
    const touchesAccount = employeePatchTouchesAccountFields(d);

    const existing = await prisma.employee.findFirst({
      where: { id, ...companyIdWhere(viewCompanyIds) },
      include: { userLink: { select: { id: true } } },
    });
    if (!existing) return errorResponse('Not found', 404);

    const companyId = existing.companyId;
    if (touchesEmployee) {
      const editIds = await getHrAccessibleCompanyIds(session.user, P.HR_EMPLOYEE_EDIT);
      if (!editIds.includes(companyId)) return errorResponse('Forbidden', 403);
    }
    if (!touchesEmployee && touchesAccount && !canHrAccountAccessView(session.user)) {
      return errorResponse('Forbidden', 403);
    }
    const accountForbidden = assertCanPatchEmployeeAccountFields(session.user, d);
    if (accountForbidden) return errorResponse(accountForbidden, 403);

    const emailNorm = d.email !== undefined && d.email ? d.email.trim().toLowerCase() : d.email;

    if (d.email !== undefined && emailNorm) {
      const emailConflict = await checkEmployeeEmailUserConflict(prisma, {
        email: emailNorm,
        employeeId: id,
        allowedUserId: existing.userLink?.id,
      });
      if (!emailConflict.ok) {
        return errorResponse(emailConflict.message, employeeEmailConflictStatus(emailConflict.code));
      }
    }

    const shouldTryProvision =
      d.provisionLogin !== false && (d.provisionNow === true || (d.email !== undefined && Boolean(emailNorm)));
    if (shouldTryProvision && !canHrAccountAccessCreate(session.user)) {
      return errorResponse('Forbidden', 403);
    }

    const data: Prisma.EmployeeUpdateInput = {};
    if (d.fullName !== undefined) data.fullName = d.fullName.trim();
    if (d.preferredName !== undefined) data.preferredName = d.preferredName?.trim() || null;
    if (d.email !== undefined) data.email = emailNorm === undefined ? undefined : emailNorm ?? null;
    if (d.phone !== undefined) data.phone = d.phone?.trim() || null;
    if (d.nationality !== undefined) {
      const parsedNationality = parseNationalityInput(d.nationality);
      if (!parsedNationality.ok) return errorResponse(parsedNationality.error, 422);
      data.nationality = parsedNationality.value;
    }
    if (d.dateOfBirth !== undefined) data.dateOfBirth = d.dateOfBirth ? new Date(d.dateOfBirth) : null;
    if (d.gender !== undefined) data.gender = d.gender?.trim() || null;
    if (d.designation !== undefined) data.designation = d.designation?.trim() || null;
    if (d.department !== undefined) data.department = d.department?.trim() || null;
    if (d.employmentType !== undefined) data.employmentType = d.employmentType?.trim() || null;
    if (d.signatureGroup !== undefined) data.signatureGroup = d.signatureGroup?.trim() || null;
    if (d.hireDate !== undefined) data.hireDate = d.hireDate ? new Date(d.hireDate) : null;
    if (d.terminationDate !== undefined) data.terminationDate = d.terminationDate ? new Date(d.terminationDate) : null;
    if (d.status !== undefined) data.status = d.status;
    if (d.emergencyContactName !== undefined) data.emergencyContactName = d.emergencyContactName?.trim() || null;
    if (d.emergencyContactPhone !== undefined) data.emergencyContactPhone = d.emergencyContactPhone?.trim() || null;
    if (d.bloodGroup !== undefined) data.bloodGroup = d.bloodGroup?.trim() || null;
    if (d.photoUrl !== undefined) data.photoUrl = d.photoUrl?.trim() || null;
    if (d.portalEnabled !== undefined) data.portalEnabled = d.portalEnabled;
    if (d.adminNotes !== undefined) data.adminNotes = d.adminNotes?.trim() || null;
    if (d.profileExtension !== undefined || (d.status !== undefined && d.status !== existing.status)) {
      const merged = mergeProfileExtensionForStatusChange(
        existing.profileExtension,
        d.profileExtension,
        existing.status,
        d.status ?? existing.status
      );
      data.profileExtension = merged as Prisma.InputJsonValue;
    }

    try {
      const emp = await prisma.$transaction(async (tx) => {
        if (d.employmentType !== undefined) {
          const nextType = d.employmentType?.trim() || null;
          const settings = await loadEmployeeCodeSettings(tx, companyId);
          const parsed = parseEmployeeCode(existing.employeeCode, settings);
          const nextPrefix = codeSettingsForEmploymentType(settings, nextType).prefix;
          if (parsed && parsed.prefix.toLowerCase() !== nextPrefix.toLowerCase()) {
            await lockEmployeeCodeAllocation(tx, companyId);
            const resolved = await resolveEmployeeCodeForTypeChange(
              tx,
              companyId,
              id,
              existing.employeeCode,
              nextType,
            );
            if (resolved !== existing.employeeCode) data.employeeCode = resolved;
          }
        }

        if (Object.keys(data).length > 0) {
          await tx.employee.update({ where: { id }, data });
        }
        if (typeof data.employeeCode === 'string') {
          await syncPayRunEmployeeCode(tx, companyId, id, data.employeeCode);
        }

        const row = await tx.employee.findUnique({
          where: { id },
          select: { email: true, fullName: true, photoUrl: true },
        });

        if (shouldTryProvision && row?.email) {
          const prov = await provisionEmployeeUser(tx, {
            employeeId: id,
            companyId,
            email: row.email,
            fullName: row.fullName,
          });
          if (!prov.ok) {
            throw new Error(`PROVISION:${prov.code}:${prov.message}`);
          }
          await tx.employee.update({
            where: { id },
            data: { portalEnabled: true },
          });
        }

        // Keep linked self-service user profile in sync with HR master record.
          if (row && (d.fullName !== undefined || d.photoUrl !== undefined)) {
            await tx.user.updateMany({
              where: { linkedEmployeeId: id },
              data: {
                ...(d.fullName !== undefined ? { name: row.fullName } : {}),
                ...(d.photoUrl !== undefined
                  ? {
                      image: row.photoUrl,
                    }
                  : {}),
              },
            });
          }

        return tx.employee.findFirst({
          where: { id },
          include: {
            visaPeriods: { orderBy: { endDate: 'desc' } },
            documents: {
              include: {
                documentType: { select: { id: true, name: true, slug: true } },
                visaPeriod: { select: { id: true, label: true } },
              },
              orderBy: { expiryDate: 'asc' },
            },
            userLink: { select: { id: true, email: true, name: true } },
          },
        });
      });
      // The name, code, type and status decide the employee's accounts.
      if (d.fullName !== undefined || d.profileExtension !== undefined || d.status !== undefined || typeof data.employeeCode === 'string') {
        await refreshEmployeeLedgers(companyId);
      }

      publishLiveUpdate({
        companyId,
        channel: 'hr',
        entity: 'employee',
        action: 'updated',
      });

      return successResponse(emp);
    } catch (e) {
      if (e instanceof Error && e.message.startsWith('PROVISION:')) {
        const parts = e.message.split(':');
        const code = parts[1];
        const msg = parts.slice(2).join(':') || 'Login provisioning failed';
        if (code === 'EMAIL_LINKED_OTHER') return errorResponse(msg, 409);
        if (code === 'EMAIL_USER_CONFLICT') return errorResponse(msg, 422);
        return errorResponse(msg, 422);
      }
      if (e instanceof Error && e.message.includes('Unique constraint')) {
        return errorResponse('Duplicate employee code or email for this company', 409);
      }
      console.error('PATCH /api/hr/employees/[id]', e);
      return errorResponse(e instanceof Error ? e.message : 'Update failed', 500);
    }
  } catch (e) {
    console.error('PATCH /api/hr/employees/[id] (outer)', e);
    return errorResponse(e instanceof Error ? e.message : 'Update failed', 500);
  }
}

export async function DELETE(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireHrSession({ permission: P.HR_EMPLOYEE_DELETE });
  if (!ctx.ok) return ctx.response;
  const { companyIds } = ctx;
  const { id } = await params;

  const existing = await prisma.employee.findFirst({
    where: { id, ...companyIdWhere(companyIds) },
  });
  if (!existing) return errorResponse('Not found', 404);

  const companyId = existing.companyId;
  const eligibility = await checkEmployeeDeleteEligibility(prisma, companyId, id);
  if (!eligibility.canDelete) {
    return errorResponse(formatEmployeeDeleteBlockMessage(eligibility), 400);
  }

  const extraFiles = await prisma.employeeExtraFile.findMany({
    where: { companyId, employeeId: id },
    select: { driveFileId: true },
  });
  for (const file of extraFiles) {
    try {
      await deleteFromDrive(file.driveFileId, companyId);
    } catch (error) {
      console.error('Failed to delete extra employee file from Drive:', error);
    }
  }

  await prisma.$transaction(async (tx) => {
    // Nothing was posted to these accounts, or the check above would have stopped the delete.
    await tx.ledgerAccount.deleteMany({ where: { companyId, employeeId: id } });
    await tx.employee.delete({ where: { id } });
  });
  publishLiveUpdate({
    companyId,
    channel: 'hr',
    entity: 'employee',
    action: 'deleted',
  });
  return successResponse({ ok: true });
}
