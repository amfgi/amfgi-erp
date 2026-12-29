import type { Prisma, PrismaClient } from '@prisma/client';

import { documentCode, isForeign, readRate, type DocumentCurrency } from '@/lib/money/documentCurrency';
import { readCompanyOperationalSettings } from '@/lib/utils/companyOperationalSettings';

/** The company's default currency: the one its stock and accounts are kept in. */
export async function companyCurrency(db: Prisma.TransactionClient | PrismaClient, companyId: string): Promise<string> {
  const company = await db.company.findUnique({ where: { id: companyId }, select: { operationalSettings: true } });
  return readCompanyOperationalSettings(company?.operationalSettings).currencyCode;
}

/** Why a document's currency cannot be saved for this company, or null. */
export function documentCurrencyProblem(currency: DocumentCurrency | undefined, companyCode: string): string | null {
  if (!isForeign(currency)) {
    const code = currency ? documentCode({ currency }) : companyCode;
    return code !== companyCode
      ? `The company's default currency is ${companyCode} now. Choose the currency and exchange rate again.`
      : null;
  }
  if (currency.base !== companyCode) return `The company's default currency is ${companyCode} now. Enter the exchange rate again.`;
  if (readRate(currency.rate) == null) return `Enter the exchange rate: how many ${currency.code} is 1 ${companyCode}.`;
  return null;
}
