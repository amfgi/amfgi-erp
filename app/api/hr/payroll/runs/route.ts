import { finalizeSalaryMonth, listOpenSalaryMonths, listSalaryMonths, previewSalaryMonth } from '@/lib/hr/payroll/salaryMonths';
import { requireSalaryCompany, salaryErrorResponse } from '@/lib/hr/payroll/salaryApi';
import { prisma } from '@/lib/db/prisma';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';

/** The finalized months and the ones that can be finalized, or with `preview=YYYY-MM` what finalizing that month would post. */
export async function GET(req: Request) {
  const ctx = await requireSalaryCompany();
  if ('error' in ctx) return ctx.error;
  const month = new URL(req.url).searchParams.get('preview')?.trim();
  try {
    if (month) return successResponse(await previewSalaryMonth(ctx.companyId, month));
    const [months, openMonths] = await Promise.all([
      listSalaryMonths(prisma, ctx.companyId),
      listOpenSalaryMonths(prisma, ctx.companyId),
    ]);
    return successResponse({ months, openMonths });
  } catch (error) {
    return salaryErrorResponse(error);
  }
}

export async function POST(req: Request) {
  const ctx = await requireSalaryCompany();
  if ('error' in ctx) return ctx.error;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object' || !Number.isInteger(body.grossFils) || !Number.isInteger(body.netFils)) {
    return errorResponse('Invalid request', 400);
  }
  try {
    const run = await finalizeSalaryMonth({
      companyId: ctx.companyId,
      userId: ctx.userId,
      month: String(body.month ?? ''),
      expectedGrossFils: body.grossFils,
      expectedNetFils: body.netFils,
      acceptManualEntries: body.acceptManualEntries === true,
    });
    return successResponse(run, 201);
  } catch (error) {
    return salaryErrorResponse(error);
  }
}
