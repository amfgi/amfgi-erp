import { prisma } from '@/lib/db/prisma';
import { listCustomerCheques, type ChequeRegisterRow } from '@/lib/accounting/customerCheques';
import { accountingErrorResponse, requireAccountingCompany } from '@/lib/accounting/http';
import { listCheques } from '@/lib/accounting/supplierPayables';
import { successResponse } from '@/lib/utils/apiResponse';

export async function GET(req: Request) {
  const ctx = await requireAccountingCompany();
  if ('error' in ctx) return ctx.error;
  const requested = new URL(req.url).searchParams.get('type');
  const type = requested === 'PAYABLE' || requested === 'RECEIVABLE' ? requested : 'ALL';
  try {
    const payable = type === 'RECEIVABLE'
      ? []
      : (await listCheques(prisma, ctx.companyId)).map((row) => ({
        id: row.id,
        type: 'PAYABLE' as const,
        date: row.date,
        issueDate: row.issueDate,
        issuedAt: row.issuedAt,
        chequeNumber: row.chequeNumber,
        partyName: row.supplierName,
        documentNumber: row.receiptNumber,
        bankAccountId: row.bankAccountId,
        bankName: row.bankName,
        amountFils: row.amountFils,
        status: row.status,
        clearedOn: row.clearedOn,
        bouncedOn: row.bouncedOn,
      }));
    const receivable = type === 'PAYABLE' ? [] : await listCustomerCheques(prisma, ctx.companyId);
    const rows: ChequeRegisterRow[] = [...payable, ...receivable].sort(
      (left, right) => right.issueDate.localeCompare(left.issueDate) || right.issuedAt.localeCompare(left.issuedAt),
    );
    const banks = [...new Map(rows.map((row) => [row.bankAccountId, { id: row.bankAccountId, name: row.bankName }])).values()]
      .sort((left, right) => left.name.localeCompare(right.name));
    return successResponse({ rows, banks });
  } catch (error) {
    return accountingErrorResponse(error);
  }
}
