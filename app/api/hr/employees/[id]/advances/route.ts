import { ensureAccountingDefaults } from '@/lib/accounting/defaults';
import { prisma } from '@/lib/db/prisma';
import { listEmployeeAdvances, postEmployeeAdvance } from '@/lib/hr/employeeAdvances';
import { readAdvanceBody } from '@/lib/hr/employeeAdvanceInput';
import { loadPaymentChoices, salaryErrorResponse } from '@/lib/hr/payroll/salaryApi';
import { companyIdWhere, requireHrSession } from '@/lib/hr/requireHrSession';
import { P } from '@/lib/permissions';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';

async function findEmployee(employeeId: string, companyIds: string[]) {
  return prisma.employee.findFirst({
    where: { id: employeeId, ...companyIdWhere(companyIds) },
    select: { id: true, companyId: true },
  });
}

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireHrSession({ permission: P.HR_PAYROLL_COMPENSATION });
  if (!ctx.ok) return ctx.response;
  const { id } = await params;
  const employee = await findEmployee(id, ctx.companyIds);
  if (!employee) return errorResponse('Employee not found', 404);
  try {
    await ensureAccountingDefaults(prisma, employee.companyId);
    const [advances, choices] = await Promise.all([
      listEmployeeAdvances(prisma, employee.companyId, employee.id),
      loadPaymentChoices(employee.companyId, ctx.session.user.id ?? null),
    ]);
    return successResponse({ advances, ...choices });
  } catch (error) {
    return salaryErrorResponse(error);
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireHrSession({ permission: P.HR_PAYROLL_COMPENSATION });
  if (!ctx.ok) return ctx.response;
  const { id } = await params;
  const employee = await findEmployee(id, ctx.companyIds);
  if (!employee) return errorResponse('Employee not found', 404);

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const input = readAdvanceBody(body);
  if (!input.ok) return errorResponse(input.error, 400);
  const { method } = input;
  if (!method) return errorResponse('Choose how the advance was paid.', 400);
  try {
    const advanceId = await prisma.$transaction((tx) => postEmployeeAdvance(tx, {
      ...input,
      method,
      companyId: employee.companyId,
      employeeId: employee.id,
      userId: ctx.session.user.id ?? null,
      newId: typeof body?.formId === 'string' && /^[0-9a-f-]{36}$/.test(body.formId) ? body.formId : undefined,
    }), { timeout: 60_000 });
    return successResponse({ id: advanceId }, 201);
  } catch (error) {
    return salaryErrorResponse(error);
  }
}
