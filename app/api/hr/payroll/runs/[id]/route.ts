import { cancelSalaryMonth, loadSalaryMonth, salaryMonthChanges } from '@/lib/hr/payroll/salaryMonths';
import { loadPaymentChoices, requireSalaryCompany, salaryErrorResponse } from '@/lib/hr/payroll/salaryApi';
import { prisma } from '@/lib/db/prisma';
import { successResponse } from '@/lib/utils/apiResponse';

type RouteContext = { params: Promise<{ id: string }> };

/** One finalized month. With `changes=1` only the employees whose pay would be different now. */
export async function GET(req: Request, context: RouteContext) {
  const ctx = await requireSalaryCompany();
  if ('error' in ctx) return ctx.error;
  const { id } = await context.params;
  try {
    const run = await loadSalaryMonth(prisma, ctx.companyId, id);
    if (new URL(req.url).searchParams.get('changes') === '1') {
      return successResponse(run.posted ? await salaryMonthChanges(ctx.companyId, run.month, run.lines) : []);
    }
    return successResponse({ ...run, ...await loadPaymentChoices(ctx.companyId, ctx.userId) });
  } catch (error) {
    return salaryErrorResponse(error);
  }
}

export async function DELETE(_req: Request, context: RouteContext) {
  const ctx = await requireSalaryCompany();
  if ('error' in ctx) return ctx.error;
  const { id } = await context.params;
  try {
    await prisma.$transaction((tx) => cancelSalaryMonth(tx, { ...ctx, id }), { timeout: 60_000 });
    return successResponse({ cancelled: true });
  } catch (error) {
    return salaryErrorResponse(error);
  }
}
