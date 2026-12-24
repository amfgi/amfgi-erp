import { listJournalParties } from '@/lib/accounting/journalParty';
import { requireAccountingCompany } from '@/lib/accounting/http';
import { prisma } from '@/lib/db/prisma';
import { successResponse } from '@/lib/utils/apiResponse';

export async function GET() {
  const ctx = await requireAccountingCompany();
  if ('error' in ctx) return ctx.error;
  return successResponse(await listJournalParties(prisma, ctx.companyId));
}
