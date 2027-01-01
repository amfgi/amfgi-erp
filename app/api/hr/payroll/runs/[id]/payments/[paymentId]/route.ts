import { cancelSalaryPayment } from '@/lib/hr/payroll/salaryMonths';
import { requireSalaryCompany, salaryErrorResponse } from '@/lib/hr/payroll/salaryApi';
import { prisma } from '@/lib/db/prisma';
import { successResponse } from '@/lib/utils/apiResponse';

/** Cancels the payment: its entry is reversed and the salary is open again. */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string; paymentId: string }> }) {
  const ctx = await requireSalaryCompany();
  if ('error' in ctx) return ctx.error;
  const { id, paymentId } = await params;
  try {
    await prisma.$transaction((tx) => cancelSalaryPayment(tx, { ...ctx, runId: id, paymentId }));
    return successResponse({ cancelled: true });
  } catch (error) {
    return salaryErrorResponse(error);
  }
}
