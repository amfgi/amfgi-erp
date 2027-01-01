import { accountingErrorResponse } from '@/lib/accounting/http';
import { readPaymentAccountMemory } from '@/lib/accounting/paymentAccountMemory';
import { listPaymentAccounts } from '@/lib/accounting/supplierPayables';
import { prisma } from '@/lib/db/prisma';
import { requireHrSession } from '@/lib/hr/requireHrSession';
import { P } from '@/lib/permissions';
import { errorResponse } from '@/lib/utils/apiResponse';

/** Salaries are finalized and paid for the company in the sidebar, by someone who may see pay. */
export async function requireSalaryCompany() {
  const ctx = await requireHrSession({ permission: P.HR_PAYROLL_COMPENSATION, requireCompanyId: true });
  if (!ctx.ok) return { error: ctx.response };
  if (!ctx.companyId) return { error: errorResponse('Choose a company first.', 400) };
  return { companyId: ctx.companyId, userId: ctx.session.user.id ?? null };
}

/** Petty cash and bank accounts for the salary and advance forms, with the ones this user picked last. */
export async function loadPaymentChoices(companyId: string, userId: string | null) {
  const [accounts, paymentAccountMemory] = await Promise.all([
    listPaymentAccounts(prisma, companyId),
    readPaymentAccountMemory(prisma, userId, companyId),
  ]);
  return { ...accounts, paymentAccountMemory };
}

export { accountingErrorResponse as salaryErrorResponse };
