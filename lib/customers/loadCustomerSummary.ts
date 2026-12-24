import type { Prisma, PrismaClient } from '@prisma/client';

import { loadCustomerReceivable } from '@/lib/customers/customerLedger';
import { filsToAmount } from '@/lib/suppliers/supplierHistoryRules';

type Db = PrismaClient | Prisma.TransactionClient;

/** Header figures of the customer page. Money and invoice counts are null for a user who may not see them. */
export async function loadCustomerSummary(
  db: Db,
  input: { companyId: string; customerId: string; canViewMoney: boolean; canViewInvoices: boolean },
) {
  const { companyId, customerId } = input;
  const mainJobs = { companyId, customerId, parentJobId: null };
  const [fileCount, jobCount, activeJobCount, variationCount, invoiceCount, receivable] = await Promise.all([
    db.customerFile.count({ where: { companyId, customerId } }),
    db.job.count({ where: mainJobs }),
    db.job.count({ where: { ...mainJobs, status: 'ACTIVE' } }),
    db.job.count({ where: { companyId, customerId, parentJobId: { not: null } } }),
    input.canViewInvoices ? db.salesInvoice.count({ where: { companyId, customerId, kind: 'INVOICE', status: 'ISSUED' } }) : null,
    input.canViewMoney ? loadCustomerReceivable(db, { companyId, customerId }) : null,
  ]);
  return {
    fileCount,
    jobCount,
    activeJobCount,
    variationCount,
    invoiceCount,
    openReceivable: receivable ? filsToAmount(receivable.receivableFils) : null,
    unpaidInvoices: receivable ? filsToAmount(receivable.unpaidInvoicesFils) : null,
    otherEntries: receivable ? filsToAmount(receivable.otherEntriesFils) : null,
  };
}
