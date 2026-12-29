import type { Prisma, PrismaClient } from '@prisma/client';

import { prisma } from '@/lib/db/prisma';
import {
  epsilonToFils,
  effectiveVatHundredths,
  formatVatPercent,
  hundredthsToDecimalString,
  vatFils,
} from '@/lib/accounting/vatRate';
import { parseReceiptHeaderMetadata, buildStockBatchReceiptHeaderMeta } from '@/lib/utils/receiptHeaderMetadata';
import { parseReceiptLineMetadata } from '@/lib/utils/receiptLineMetadata';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';

type Db = Prisma.TransactionClient | PrismaClient;

export async function readVatHundredths(db: Db, companyId: string): Promise<number> {
  const row = await db.company.findUnique({
    where: { id: companyId },
    select: { vatPercent: true },
  });
  return effectiveVatHundredths(row?.vatPercent == null ? null : row.vatPercent.toString());
}

export async function saveVatPercent(companyId: string, hundredths: number): Promise<void> {
  await prisma.company.update({
    where: { id: companyId },
    data: { vatPercent: hundredthsToDecimalString(hundredths) },
  });
}

export function vatRatePayload(hundredths: number) {
  return { hundredths, percent: formatVatPercent(hundredths) };
}

function billedAmount(meta: unknown, totalCost: { toString(): string } | number | null): number {
  const line = parseReceiptLineMetadata(meta);
  if (line.billQuantity != null && line.displayUnitCost != null) return line.billQuantity * line.displayUnitCost;
  if (line.displayQuantity != null && line.displayUnitCost != null) return line.displayQuantity * line.displayUnitCost;
  return decimalToNumberOrZero(totalCost as never);
}

/** Writes the company VAT onto every batch header. The bill journal reads that header. */
export async function writeStockInVatHeader(
  tx: Prisma.TransactionClient,
  companyId: string,
  receiptNumber: string,
  includeTax: boolean,
  /** The VAT of a bill in another currency, already worked out there and converted. */
  convertedTaxFils?: number,
): Promise<void> {
  const batches = await tx.stockBatch.findMany({
    where: { companyId, receiptNumber },
  });
  if (batches.length === 0) return;
  const billSubtotal = batches.reduce((sum, batch) => sum + billedAmount(batch.meta, batch.totalCost), 0);
  const subtotalFils = epsilonToFils(billSubtotal);
  const hundredths = await readVatHundredths(tx, companyId);
  const taxFils = includeTax ? convertedTaxFils ?? vatFils(subtotalFils, hundredths) : 0;
  const taxAmount = includeTax ? Number(hundredthsToDecimalString(taxFils)) : null;
  const billAmount = Number(hundredthsToDecimalString(subtotalFils + taxFils));

  for (const batch of batches) {
    const header = parseReceiptHeaderMetadata(batch.meta);
    const headerMeta = buildStockBatchReceiptHeaderMeta({
      ...header,
      includeTax,
      taxAmount,
      billAmount,
    });
    const current = batch.meta && typeof batch.meta === 'object' && !Array.isArray(batch.meta)
      ? batch.meta
      : {};
    await tx.stockBatch.update({
      where: { id: batch.id },
      data: {
        meta: {
          ...current,
          ...(headerMeta && typeof headerMeta === 'object' && !Array.isArray(headerMeta) ? headerMeta : {}),
        },
      },
    });
  }
}
