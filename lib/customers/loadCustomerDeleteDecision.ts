import type { PrismaClient } from '@prisma/client';

import { customerDeleteDecision, type CustomerDeleteDecision } from '@/lib/customers/customerDeleteDecision';

export async function loadCustomerDeleteDecision(
  db: PrismaClient,
  input: { companyId: string; customerId: string; source: string },
): Promise<CustomerDeleteDecision> {
  const where = { companyId: input.companyId, customerId: input.customerId };
  const [jobCount, salesRecordCount, invoiceCount, ledgerCount, journalLineCount] = await Promise.all([
    db.job.count({ where }),
    db.salesQuery.count({ where }),
    db.salesInvoice.count({ where }),
    db.ledgerAccount.count({ where }),
    db.journalLine.count({ where }),
  ]);
  return customerDeleteDecision({ source: input.source, jobCount, salesRecordCount, invoiceCount, ledgerCount, journalLineCount });
}
