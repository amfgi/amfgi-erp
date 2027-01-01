import { paySalaries } from '@/lib/hr/payroll/salaryMonths';
import { requireSalaryCompany, salaryErrorResponse } from '@/lib/hr/payroll/salaryApi';
import { prisma } from '@/lib/db/prisma';
import { parseAdvanceAmount, parseRecordDate } from '@/lib/hr/employeeRecordValidation';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireSalaryCompany();
  if ('error' in ctx) return ctx.error;
  const { id } = await params;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object' || !Array.isArray(body.lines)) return errorResponse('Invalid request', 400);
  const date = parseRecordDate(body.date);
  if (!date) return errorResponse('Enter a date.', 400);
  if (body.method !== 'CASH' && body.method !== 'DEPOSIT') return errorResponse('Choose Cash or Deposit.', 400);
  const lines: Array<{ lineId: string; amount: string; openFils: number }> = [];
  for (const line of body.lines as Array<Record<string, unknown> | null>) {
    const amount = parseAdvanceAmount(line?.amount);
    if (!amount) return errorResponse('Enter amounts greater than zero, with at most two decimal places.', 400);
    lines.push({ lineId: String(line?.lineId ?? ''), amount, openFils: Number(line?.openFils) });
  }
  try {
    const method: 'CASH' | 'DEPOSIT' = body.method;
    const saved = await prisma.$transaction((tx) => paySalaries(tx, {
      ...ctx,
      runId: id,
      date,
      method,
      accountId: String(body.accountId ?? ''),
      lines,
    }), { timeout: 60_000 });
    return successResponse(saved, 201);
  } catch (error) {
    return salaryErrorResponse(error);
  }
}
