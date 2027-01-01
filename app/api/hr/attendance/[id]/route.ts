import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { publishLiveUpdate } from '@/lib/live-updates/server';
import { P } from '@/lib/permissions';
import { companyIdWhere, requireHrSession, requirePerm } from '@/lib/hr/requireHrSession';
import { successResponse, errorResponse } from '@/lib/utils/apiResponse';
import { readEmployeeTypeSettingsFromCompanyData } from '@/lib/hr/employeeTypeSettings';
import {
  calculateOvertimeMinutes,
  resolveBasicHoursForEmployee,
} from '@/lib/hr/attendanceBasicHours';
import { workedMinutesFromPunches } from '@/lib/hr/attendanceDuration';
import { ownJobIdToSave } from '@/lib/hr/jobAttendance';
import { z } from 'zod';

const PatchSchema = z.object({
  checkInAt: z.string().optional().nullable(),
  checkOutAt: z.string().optional().nullable(),
  breakStartAt: z.string().optional().nullable(),
  breakEndAt: z.string().optional().nullable(),
  status: z.enum(['PRESENT', 'ABSENT', 'LEAVE', 'HALF_DAY', 'MISSING_PUNCH']).optional(),
  leaveType: z.enum(['ANNUAL', 'SICK', 'EMERGENCY', 'ONE_DAY']).optional().nullable(),
  remarks: z.string().max(2000).optional().nullable(),
  workflowStatus: z.enum(['DRAFT', 'SUBMITTED', 'APPROVED']).optional(),
  lateMinutes: z.number().int().min(0).optional(),
  earlyLeaveMinutes: z.number().int().min(0).optional(),
  overtimeMinutes: z.number().int().min(0).optional(),
  refreshBasicHoursFromTypeSettings: z.boolean().optional(),
});

function parseDt(s: string | null): Date | null {
  if (s === null || s === '') return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireHrSession({ permission: P.HR_ATTENDANCE_EDIT });
  if (!ctx.ok) return ctx.response;
  const { session, companyIds } = ctx;
  const { id } = await params;

  const existing = await prisma.attendanceEntry.findFirst({
    where: { id, ...companyIdWhere(companyIds) },
    include: {
      employee: { select: { profileExtension: true } },
      workAssignment: { select: { shiftStart: true, shiftEnd: true } },
    },
  });
  if (!existing) return errorResponse('Not found', 404);
  const companyId = existing.companyId;

  const body = await req.json();
  const parsed = PatchSchema.safeParse(body);
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message ?? 'Validation error', 422);
  const d = parsed.data;

  const data: Record<string, unknown> = {};
  if (d.checkInAt !== undefined) data.checkInAt = parseDt(d.checkInAt);
  if (d.checkOutAt !== undefined) data.checkOutAt = parseDt(d.checkOutAt);
  if (d.breakStartAt !== undefined) data.breakStartAt = parseDt(d.breakStartAt);
  if (d.breakEndAt !== undefined) data.breakEndAt = parseDt(d.breakEndAt);
  if (d.status !== undefined) data.status = d.status;
  if (d.remarks !== undefined) data.remarks = d.remarks?.trim() || null;
  const nextStatusForLeave = d.status ?? existing.status;
  if (d.leaveType !== undefined) {
    data.leaveType = d.leaveType;
  } else if (d.status !== undefined && d.status !== 'LEAVE') {
    data.leaveType = null;
  } else if (nextStatusForLeave === 'LEAVE' && !existing.leaveType && d.leaveType === undefined) {
    data.leaveType = 'ANNUAL';
  }

  const nextCheckIn = d.checkInAt !== undefined ? parseDt(d.checkInAt) : existing.checkInAt;
  const nextCheckOut = d.checkOutAt !== undefined ? parseDt(d.checkOutAt) : existing.checkOutAt;
  const nextBreakStart =
    d.breakStartAt !== undefined ? parseDt(d.breakStartAt) : (existing as typeof existing & { breakStartAt?: Date | null }).breakStartAt;
  const nextBreakEnd =
    d.breakEndAt !== undefined ? parseDt(d.breakEndAt) : (existing as typeof existing & { breakEndAt?: Date | null }).breakEndAt;
  const nextStatus = d.status ?? existing.status;
  if (d.status !== undefined) {
    data.jobId = ownJobIdToSave({
      status: nextStatus,
      workAssignmentId: existing.workAssignmentId,
      requestedJobId: undefined,
      storedJobId: existing.jobId,
    });
  }
  const workDateYmd = existing.workDate.toISOString().slice(0, 10);
  const wa = existing.workAssignment;
  let dutyStart: Date | null = null;
  let dutyEnd: Date | null = null;
  if (wa?.shiftStart) dutyStart = parseDt(`${workDateYmd}T${wa.shiftStart}:00`);
  if (wa?.shiftEnd) dutyEnd = parseDt(`${workDateYmd}T${wa.shiftEnd}:00`);
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { hrEmployeeTypeSettings: true, printTemplates: true },
  });
  const typeSettings = readEmployeeTypeSettingsFromCompanyData(company);
  const basicHours = d.refreshBasicHoursFromTypeSettings
    ? resolveBasicHoursForEmployee(existing.employee.profileExtension, typeSettings)
    : Number(existing.basicHours);
  if (d.refreshBasicHoursFromTypeSettings) {
    data.basicHours = basicHours;
  }

  const calculatedLate =
    dutyStart && nextCheckIn
      ? Math.max(0, Math.round((nextCheckIn.getTime() - dutyStart.getTime()) / 60000))
      : 0;
  const calculatedEarly =
    dutyEnd && nextCheckOut
      ? Math.max(0, Math.round((dutyEnd.getTime() - nextCheckOut.getTime()) / 60000))
      : 0;
  const workedMinutes = workedMinutesFromPunches({
    checkInAt: nextCheckIn,
    checkOutAt: nextCheckOut,
    breakStartAt: nextBreakStart,
    breakEndAt: nextBreakEnd,
  });
  const calculatedOvertime = calculateOvertimeMinutes(workedMinutes, basicHours, nextStatus);

  data.lateMinutes = d.lateMinutes ?? calculatedLate;
  data.earlyLeaveMinutes = d.earlyLeaveMinutes ?? calculatedEarly;
  data.overtimeMinutes = d.overtimeMinutes ?? calculatedOvertime;

  if (d.workflowStatus !== undefined) {
    if (d.workflowStatus === 'SUBMITTED' && existing.workflowStatus === 'DRAFT') {
    data.workflowStatus = 'SUBMITTED';
    } else if (d.workflowStatus === 'APPROVED') {
      if (!requirePerm(session.user, P.HR_ATTENDANCE_APPROVE)) {
        return errorResponse('Forbidden', 403);
      }
      data.workflowStatus = 'APPROVED';
      data.approvedAt = new Date();
      data.approvedById = session.user.id;
    } else if (d.workflowStatus === 'DRAFT') {
      data.workflowStatus = 'DRAFT';
      data.approvedAt = null;
      data.approvedById = null;
    }
  }

  const row = await prisma.attendanceEntry.update({
    where: { id },
    data: data as Prisma.AttendanceEntryUncheckedUpdateInput,
    include: {
      employee: { select: { id: true, fullName: true, employeeCode: true } },
      workAssignment: true,
    },
  });
  publishLiveUpdate({
    companyId,
    channel: 'hr',
    entity: 'attendance',
    action: 'updated',
  });
  return successResponse(row);
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireHrSession({ permission: P.HR_ATTENDANCE_EDIT });
  if (!ctx.ok) return ctx.response;
  const { companyIds } = ctx;
  const { id } = await params;

  const existing = await prisma.attendanceEntry.findFirst({
    where: { id, ...companyIdWhere(companyIds) },
    select: { id: true, companyId: true, leaveRequestId: true },
  });
  if (!existing) return errorResponse('Not found', 404);
  const companyId = existing.companyId;
  if (existing.leaveRequestId) {
    return errorResponse('This row is linked to a leave request. Remove it from leave management instead.', 403);
  }

  await prisma.attendanceEntry.delete({ where: { id } });
  publishLiveUpdate({
    companyId,
    channel: 'hr',
    entity: 'attendance',
    action: 'deleted',
  });
  return successResponse({ ok: true });
}
