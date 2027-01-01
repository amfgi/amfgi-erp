import { prisma } from '@/lib/db/prisma';
import { cancelEmployeeAdvance, postEmployeeAdvance } from '@/lib/hr/employeeAdvances';
import { readAdvanceBody, readMonthlyRecovery } from '@/lib/hr/employeeAdvanceInput';
import { parseAdvanceNote } from '@/lib/hr/employeeRecordValidation';
import { salaryErrorResponse } from '@/lib/hr/payroll/salaryApi';
import { companyIdWhere, requireHrSession } from '@/lib/hr/requireHrSession';
import { dateFromYmd } from '@/lib/hr/workDate';
import { P } from '@/lib/permissions';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';

type RouteContext = { params: Promise<{ id: string; advanceId: string }> };

async function loadAdvance({ params }: RouteContext) {
  const ctx = await requireHrSession({ permission: P.HR_PAYROLL_COMPENSATION });
  if (!ctx.ok) return { error: ctx.response };
  const { id, advanceId } = await params;
  const advance = await prisma.employeeAdvance.findFirst({
    where: { id: advanceId, employeeId: id, ...companyIdWhere(ctx.companyIds) },
    select: { id: true, companyId: true, employeeId: true, journalEntryId: true, cancelledAt: true },
  });
  if (!advance) return { error: errorResponse('Advance not found', 404) };
  return { advance, userId: ctx.session.user.id ?? null };
}

/**
 * A posted advance keeps its date, amount and account, so only the note and the monthly cut change. An older record
 * that was never posted can be changed freely, and is posted when a payment method comes with it.
 */
export async function PATCH(req: Request, context: RouteContext) {
  const found = await loadAdvance(context);
  if ('error' in found) return found.error;
  const { advance, userId } = found;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  try {
    if (advance.journalEntryId) {
      if (advance.cancelledAt) return errorResponse('This advance is cancelled, so it cannot be changed.', 409);
      const note = parseAdvanceNote(body?.note);
      if (body?.note != null && body.note !== '' && !note) return errorResponse('Note must be 2000 characters or less', 400);
      const monthly = readMonthlyRecovery(body?.monthlyRecovery);
      if (!monthly.ok) return errorResponse(monthly.error, 400);
      await prisma.employeeAdvance.update({ where: { id: advance.id }, data: { note, monthlyRecovery: monthly.value } });
      return successResponse({ id: advance.id });
    }
    const input = readAdvanceBody(body);
    if (!input.ok) return errorResponse(input.error, 400);
    const { method } = input;
    if (method) {
      await prisma.$transaction((tx) => postEmployeeAdvance(tx, {
        ...input,
        method,
        companyId: advance.companyId,
        employeeId: advance.employeeId,
        userId,
        advanceId: advance.id,
      }), { timeout: 60_000 });
    } else {
      await prisma.employeeAdvance.updateMany({
        where: { id: advance.id, journalEntryId: null },
        data: { advanceDate: dateFromYmd(input.date), amount: input.amount, note: input.note },
      });
    }
    return successResponse({ id: advance.id });
  } catch (error) {
    return salaryErrorResponse(error);
  }
}

/** Deletes a record that was never posted. A posted advance is cancelled, and its entry is reversed. */
export async function DELETE(_: Request, context: RouteContext) {
  const found = await loadAdvance(context);
  if ('error' in found) return found.error;
  const { advance, userId } = found;
  try {
    if (!advance.journalEntryId) {
      await prisma.employeeAdvance.deleteMany({ where: { id: advance.id, journalEntryId: null } });
      return successResponse({ deleted: true });
    }
    await prisma.$transaction((tx) => cancelEmployeeAdvance(tx, {
      companyId: advance.companyId,
      employeeId: advance.employeeId,
      userId,
      advanceId: advance.id,
    }));
    return successResponse({ cancelled: true });
  } catch (error) {
    return salaryErrorResponse(error);
  }
}
