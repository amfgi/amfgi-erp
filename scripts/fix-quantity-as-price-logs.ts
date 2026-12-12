/**
 * Fix price-history rows where a goods-receipt quantity was saved as the price.
 * Dry-run unless --apply is passed. Rows are updated in place and never deleted.
 *
 *   npx tsx scripts/fix-quantity-as-price-logs.ts
 *   npx tsx scripts/fix-quantity-as-price-logs.ts --apply
 */
import 'dotenv/config';
import { prisma } from '../lib/db/prisma';
import { decimalToNumberOrZero } from '../lib/utils/decimal';
import { parseReceiptLineMetadata } from '../lib/utils/receiptLineMetadata';
import { RECEIPT_PRICE_LOG_NOTE_PREFIX } from '../lib/utils/priceLogNotes';
import {
  groupPriceColumnUpdates,
  planQuantityPriceFixes,
  type PriceAmountChange,
  type QuantityPriceBatch,
  type QuantityPriceLog,
} from '../lib/stock/quantityPriceLogFix';

function printChange(change: PriceAmountChange, materialName: string) {
  const receipt = change.receiptNumber ?? 'next row';
  console.log(
    `${change.field} ${materialName} ${receipt} ${change.from} -> ${change.to} (${change.logId})`
  );
}

async function main() {
  const apply = process.argv.includes('--apply');
  const receiptLogs = await prisma.priceLog.findMany({
    where: { notes: { startsWith: RECEIPT_PRICE_LOG_NOTE_PREFIX } },
    select: { companyId: true, materialId: true },
  });
  const materialKeys = new Map<string, { companyId: string; materialId: string }>();
  for (const log of receiptLogs) {
    materialKeys.set(`${log.companyId}\0${log.materialId}`, log);
  }
  const materials = [...materialKeys.values()];
  if (materials.length === 0) {
    console.log('No goods-receipt price logs.');
    return;
  }

  const logs = await prisma.priceLog.findMany({
    where: {
      OR: materials.map((material) => ({
        companyId: material.companyId,
        materialId: material.materialId,
      })),
    },
    orderBy: [{ timestamp: 'asc' }, { id: 'asc' }],
  });
  const normalizedLogs: QuantityPriceLog[] = logs.map((log) => ({
    id: log.id,
    companyId: log.companyId,
    materialId: log.materialId,
    previousPrice: decimalToNumberOrZero(log.previousPrice),
    currentPrice: decimalToNumberOrZero(log.currentPrice),
    notes: log.notes,
    timestamp: log.timestamp,
  }));

  const receiptNumbers = [
    ...new Set(
      normalizedLogs
        .map((log) => {
          const notes = log.notes ?? '';
          return notes.startsWith(RECEIPT_PRICE_LOG_NOTE_PREFIX)
            ? notes.slice(RECEIPT_PRICE_LOG_NOTE_PREFIX.length).trim()
            : '';
        })
        .filter((receiptNumber) => receiptNumber && receiptNumber !== 'N/A')
    ),
  ];
  const batches = await prisma.stockBatch.findMany({
    where: { receiptNumber: { in: receiptNumbers } },
    select: {
      companyId: true,
      materialId: true,
      receiptNumber: true,
      quantityReceived: true,
      unitCost: true,
      notes: true,
      meta: true,
    },
  });
  const normalizedBatches: QuantityPriceBatch[] = batches.flatMap((batch) => {
    if (!batch.receiptNumber) return [];
    const meta = parseReceiptLineMetadata(batch.meta);
    return [
      {
        companyId: batch.companyId,
        materialId: batch.materialId,
        receiptNumber: batch.receiptNumber,
        quantityReceived: decimalToNumberOrZero(batch.quantityReceived),
        unitCost: decimalToNumberOrZero(batch.unitCost),
        displayQuantity: meta.displayQuantity,
        notes: batch.notes,
      },
    ];
  });

  const { changes, skips } = planQuantityPriceFixes(normalizedLogs, normalizedBatches);
  const namedIds = [...new Set([...changes, ...skips].map((row) => row.materialId))];
  const materialRows = namedIds.length
    ? await prisma.material.findMany({
        where: { id: { in: namedIds } },
        select: { id: true, name: true },
      })
    : [];
  const materialName = new Map(materialRows.map((row) => [row.id, row.name]));
  for (const skip of skips) {
    console.log(
      `skip ${skip.reason} ${materialName.get(skip.materialId) ?? skip.materialId} ${skip.receiptNumber} ${skip.logId}`
    );
  }
  for (const change of changes) printChange(change, materialName.get(change.materialId) ?? change.materialId);
  console.log(`${changes.length} change(s), ${skips.length} skip(s).`);
  if (!apply) {
    console.log('Dry run only. Pass --apply to write these price columns.');
    return;
  }
  if (changes.length === 0) return;

  const byLog = groupPriceColumnUpdates(changes);
  await prisma.$transaction(
    [...byLog.entries()].map(([id, data]) => prisma.priceLog.update({ where: { id }, data }))
  );
  console.log(`Updated ${byLog.size} price log row(s).`);
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
