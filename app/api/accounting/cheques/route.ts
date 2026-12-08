import { prisma } from '@/lib/db/prisma';
import { listCustomerCheques, type ChequeRegisterRow } from '@/lib/accounting/customerCheques';
import { accountingErrorResponse, requireAccountingCompany } from '@/lib/accounting/http';
import { listCheques } from '@/lib/accounting/supplierPayables';
import { successResponse } from '@/lib/utils/apiResponse';

export async function GET(req: Request) {
  const ctx = await requireAccountingCompany();
  if ('error' in ctx) return ctx.error;
  const type = new URL(req.url).searchParams.get('type') === 'RECEIVABLE' ? 'RECEIVABLE' : 'PAYABLE';
  try {
    const rows: ChequeRegisterRow[] = type === 'RECEIVABLE'
      ? await listCustomerCheques(prisma, ctx.companyId)
      : (await listCheques(prisma, ctx.companyId)).map((row) => ({
        id: row.id,
        type: 'PAYABLE' as const,
        date: row.date,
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
    const banks = [...new Map(rows.map((row) => [row.bankAccountId, { id: row.bankAccountId, name: row.bankName }])).values()]
      .sort((left, right) => left.name.localeCompare(right.name));
    return successResponse({ rows, banks });
  } catch (error) {
    return accountingErrorResponse(error);
  }
}
