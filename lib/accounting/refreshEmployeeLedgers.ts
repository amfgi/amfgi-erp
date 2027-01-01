import { prisma } from '@/lib/db/prisma';
import { ensureAccountingDefaults } from '@/lib/accounting/defaults';
import { syncEmployeeLedgers } from '@/lib/accounting/employeeLedgers';

/**
 * Called after an employee is added or changed. The employee is already saved, so a chart problem is only logged here:
 * the accounts are tried again when the chart is opened and when a salary or advance is posted.
 */
export async function refreshEmployeeLedgers(companyId: string): Promise<void> {
  try {
    await ensureAccountingDefaults(prisma, companyId);
    await prisma.$transaction((tx) => syncEmployeeLedgers(tx, companyId), { timeout: 60_000 });
  } catch (error) {
    console.error('[employee ledgers]', error);
  }
}
