import { Prisma } from '@prisma/client';
import { auth } from '@/auth';
import { ensureAccountingDefaults } from '@/lib/accounting/defaults';
import { createDispatchExpensePoster, reverseDispatchExpenseJournal } from '@/lib/accounting/dispatchExpense';
import { readVatHundredths, writeStockInVatHeader } from '@/lib/accounting/companyVat';
import { vatFils } from '@/lib/accounting/vatRate';
import { companyCurrency, documentCurrencyProblem } from '@/lib/money/companyCurrency';
import { AED_DOCUMENT, cleanDocumentCurrency, documentDecimals, documentRate, isForeign, receiptInBase } from '@/lib/money/documentCurrency';
import { postReceiptVendorBill } from '@/lib/accounting/supplierPayables';
import {
  documentDateProblem,
  dubaiTomorrowYmd,
  EARLIER_OR_TODAY_MESSAGE,
  THROUGH_TOMORROW_MESSAGE,
} from '@/lib/documents/documentDateLimit';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';
import { prisma } from '@/lib/db/prisma';
import { heavyTransactionOptions } from '@/lib/db/transactionOptions';
import { successResponse, errorResponse } from '@/lib/utils/apiResponse';
import { buildTransactionActorFields } from '@/lib/utils/auditActor';
import { decimalEqualsNullable, decimalToNumber, decimalToNumberOrZero, toStockQtyDecimal } from '@/lib/utils/decimal';
import { z } from 'zod';
import { calculateFIFOConsumption, FIFO_BATCH_ORDER } from '@/lib/utils/fifoConsumption';
import { createBatchData } from '@/lib/utils/stockBatchManagement';
import {
  consumeTransactionBatchQuantities,
  createTransactionBatchRecords,
  normalizeTransactionBatchLinks,
  restoreTransactionBatchQuantities,
  type TransactionBatchLinkInput,
} from '@/lib/utils/transactionBatchLinks';
import { resolveQuantityToBase, resolveFactorToBase } from '@/lib/utils/materialUomDb';
import { inventoryPriceFromReceiptLine, type ReceiptInventoryPrice } from '@/lib/stock/receiptInventoryPrice';
import { buildReceiptPriceLogNote } from '@/lib/utils/receiptPriceLogs';
import {
  buildStockBatchReceiptHeaderMeta,
  mergeStockBatchReceiptMeta,
} from '@/lib/utils/receiptHeaderMetadata';
import { buildStockBatchReceiptLineMeta } from '@/lib/utils/receiptLineMetadata';
import { assertNotInvoiceStock } from '@/lib/sales/invoiceStock';
import { applyMaterialWarehouseDelta, resolveEffectiveWarehouse } from '@/lib/warehouses/stockWarehouses';
import {
  isDeliveryNoteStockMovement,
  readCompanyOperationalSettings,
  shouldLinkNewDeliveryNoteAsDispatch,
  stockOutCountsAsDispatch,
} from '@/lib/utils/companyOperationalSettings';
import { publishLiveUpdate } from '@/lib/live-updates/server';
import { recalculateAssemblyAncestorsTx } from '@/lib/utils/materialAssembly';
import {
  buildCustomerDriveFolderName,
  buildJobDriveFolderName,
  buildSignedDeliveryNoteDriveFileName,
  moveDriveFile,
} from '@/lib/utils/googleDrive';
import { extractGoogleDriveFileId } from '@/lib/utils/googleDriveUrl';
import { upsertStockExceptionApproval } from '@/lib/utils/stockExceptionApproval';
import { getEffectiveGoogleDriveRootFolderId } from '@/lib/utils/globalSettings';
import {
  assertDeliveryNoteNumberAvailable,
  formatDeliveryNoteDriveLabel,
  getNextDeliveryNoteNumber,
  replaceDeliveryNoteContactInNotes,
  replaceDeliveryNoteNumberInNotes,
  resolveDeliveryNoteNumber,
} from '@/lib/deliveryNoteNumber';
import {
  buildDispatchRevisionLinesFromStockOutIds,
  postingDateKeyFromRequest,
  recordDispatchEntryRevision,
  type DispatchRevisionLine,
} from '@/lib/dispatchEntryRevision';
import {
  issueSubcontractDeliveryNote,
  reverseSubcontractIssue,
} from '@/lib/stock/subcontractDeliveryNote';
import { movementCost } from '@/lib/materials/nonStock';

type DeliveryNoteCustomItemPayload = {
  lineNo?: string;
  name: string;
  description?: string;
  unit: string;
  qty: string;
};

async function applyDeliveryNoteStructuredFields(
  tx: Prisma.TransactionClient,
  deliveryNoteId: string,
  params: {
    materialDispatchSkipped: boolean;
    baseNotes?: string | null;
    deliveryNoteCustomItems?: DeliveryNoteCustomItemPayload[] | null;
    deliveryContactPerson?: string | null;
    deliveryType?: 'DISPATCH' | 'SUBCONTRACT';
    supplierId?: string | null;
    sourceWarehouseId?: string | null;
    targetWarehouseId?: string | null;
    referenceJobId?: string | null;
    transitStatus?: 'ON_TRANSIT' | 'PARTIALLY_RECEIVED' | 'RECEIVED' | null;
  }
) {
  const data: Prisma.DeliveryNoteUncheckedUpdateInput = {
    materialDispatchSkipped: params.materialDispatchSkipped,
  };
  if (params.deliveryType !== undefined) data.deliveryType = params.deliveryType;
  if (params.supplierId !== undefined) data.supplierId = params.supplierId?.trim() || null;
  if (params.sourceWarehouseId !== undefined) data.sourceWarehouseId = params.sourceWarehouseId?.trim() || null;
  if (params.targetWarehouseId !== undefined) data.targetWarehouseId = params.targetWarehouseId?.trim() || null;
  if (params.referenceJobId !== undefined) data.referenceJobId = params.referenceJobId?.trim() || null;
  if (params.transitStatus !== undefined) data.transitStatus = params.transitStatus;
  if (params.deliveryContactPerson !== undefined) {
    data.contactPerson = params.deliveryContactPerson?.trim() ? params.deliveryContactPerson.trim() : null;
  }
  if (params.baseNotes !== undefined) {
    data.documentNotes = params.baseNotes?.trim() ? params.baseNotes.trim() : null;
  }
  if (params.deliveryNoteCustomItems !== undefined && params.deliveryNoteCustomItems !== null) {
    const rows = params.deliveryNoteCustomItems.map((c) => ({
      ...(c.lineNo?.trim() ? { lineNo: c.lineNo.trim() } : {}),
      name: c.name.trim(),
      ...(c.description?.trim() ? { description: c.description.trim() } : {}),
      unit: c.unit.trim(),
      qty: c.qty.trim(),
    }));
    data.customItemsJson = rows.length > 0 ? rows : [];
  }
  await tx.deliveryNote.update({
    where: { id: deliveryNoteId },
    data,
  });
}

function buildStockInReceiptNote(notes?: string, receiptNumber?: string) {
  const trimmed = notes?.trim() || '';
  if (!receiptNumber) return trimmed || null;
  const marker = `[RECEIPT:${receiptNumber}]`;
  return trimmed ? `${trimmed}\n${marker}` : marker;
}

function buildStockOutOverrideNote(notes?: string, overrideReason?: string) {
  const trimmedNotes = notes?.trim() || '';
  const trimmedReason = overrideReason?.trim() || '';
  if (!trimmedReason) return trimmedNotes || null;
  const marker = `[OVERRIDE_REASON:${trimmedReason}]`;
  return trimmedNotes ? `${marker}\n${trimmedNotes}` : marker;
}

function buildReturnBatchLinks(
  stockOutTxnId: string,
  materialId: string,
  warehouseId: string,
  txDate: Date,
  quantityToReturn: number,
  sourceLinks: readonly TransactionBatchLinkInput[],
  fallbackUnitCost: number,
  notes?: string | null
) {
  let remaining = quantityToReturn;
  const returnLinks: TransactionBatchLinkInput[] = [];
  let syntheticBatch:
    | {
        materialId: string;
        warehouseId: string;
        batchNumber: string;
        quantityReceived: number;
        quantityAvailable: number;
        unitCost: number;
        totalCost: number;
        receivedDate: Date;
        supplier: string;
        notes: string;
      }
    | null = null;

  for (const sourceLink of sourceLinks) {
    if (remaining <= 0) break;
    const quantityFromBatch = Math.min(remaining, sourceLink.quantityFromBatch);
    if (quantityFromBatch <= 0) continue;

    returnLinks.push({
      batchId: sourceLink.batchId,
      batchNumber: sourceLink.batchNumber,
      quantityFromBatch,
      unitCost: sourceLink.unitCost,
      costAmount: quantityFromBatch * sourceLink.unitCost,
    });
    remaining -= quantityFromBatch;
  }

  if (remaining > 0) {
    const syntheticBatchNumber = `RETURN-${stockOutTxnId.slice(-8).toUpperCase()}-${Date.now().toString(36).toUpperCase()}`;
    syntheticBatch = {
      materialId,
      warehouseId,
      batchNumber: syntheticBatchNumber,
      quantityReceived: remaining,
      quantityAvailable: remaining,
      unitCost: fallbackUnitCost,
      totalCost: remaining * fallbackUnitCost,
      receivedDate: txDate,
      supplier: 'Return Adjustment',
      notes: notes?.trim()
        ? `Auto-created return batch for previously batchless quantity. ${notes.trim()}`
        : 'Auto-created return batch for previously batchless quantity.',
    };
  }

  return { returnLinks, syntheticBatch };
}

/** Optional id/name fields: treat blank strings as omitted (client often sends ""). */
function optionalNonEmptyString() {
  return z.preprocess(
    (value) => {
      if (value == null) return undefined;
      if (typeof value === 'string' && value.trim() === '') return undefined;
      return typeof value === 'string' ? value.trim() : value;
    },
    z.string().min(1).optional()
  );
}

const LineSchema = z.object({
  materialId:     z.string().min(1),
  quantity:       z.number().finite().min(0),
  billQuantity:   z.number().finite().min(0).optional(),
  quantityUomId:  z.string().optional(),
  /// In the currency of the bill. Stock and accounts get it in the company's default currency.
  unitCost:       z.number().finite().min(0).optional(),
  returnQty:      z.number().finite().min(0).optional(),
  warehouseId:    optionalNonEmptyString(),
  targetWarehouseId: optionalNonEmptyString(),
});

const BatchSchema = z.object({
  type:          z.enum(['STOCK_IN', 'STOCK_OUT']),
  lines:         z.array(LineSchema),
  receiptNumber: z.string().max(50).optional().transform((val) => val && val.trim().length > 0 ? val.trim() : undefined),
  lpoNumber: z.string().max(100).optional().transform((val) => val && val.trim().length > 0 ? val.trim() : undefined),
  localPurchaseOrderId: optionalNonEmptyString(),
  supplierInvoiceNumber: z.string().max(100).optional().transform((val) => val && val.trim().length > 0 ? val.trim() : undefined),
  jobId:         z.string().optional(),
  supplier:      z.string().max(100).optional(),
  supplierId:    optionalNonEmptyString(),
  overrideReason: z.string().max(500).optional(),
  notes:         z.string().max(20000).optional(),
  /// User notes for the delivery note document (not composed with headers). Optional for legacy clients.
  baseNotes:     z.string().max(20000).optional(),
  deliveryNoteCustomItems: z
    .array(
      z.object({
        lineNo: z.string().max(50).optional(),
        name: z.string().max(500),
        description: z.string().max(2000).optional(),
        unit: z.string().max(50).optional().default(''),
        qty: z.string().max(50).optional().default(''),
      })
    )
    .max(500)
    .optional(),
  date:          z.string().optional(),
  isDeliveryNote: z.boolean().optional(),
  deliveryNoteNumber: z.number().int().positive().optional(),
  deliveryContactPerson: z.string().max(200).optional(),
  deliveryType: z.enum(['DISPATCH', 'SUBCONTRACT']).optional().default('DISPATCH'),
  sourceWarehouseId: optionalNonEmptyString(),
  targetWarehouseId: optionalNonEmptyString(),
  referenceJobId: optionalNonEmptyString(),
  existingTransactionIds: z.array(z.string()).optional(),
  existingDeliveryNoteId: optionalNonEmptyString(),
  billAmount:    z.number().finite().optional(),
  includeTax:    z.boolean().optional(),
  taxAmount:     z.number().finite().optional(),
  currency:      z.object({ code: z.string().max(3), rate: z.string().max(24), base: z.string().max(3) }).optional(),
  warehouseId:   optionalNonEmptyString(),
  materialUpdates: z.array(z.object({
    materialId: z.string(),
    unitCost: z.number().finite(),
    quantityUomId: z.string().optional(),
  })).optional(),
})
  .refine(
    (data) => data.lines.length > 0 || data.isDeliveryNote === true,
    { message: 'At least one line item required, or enable custom items only for delivery notes', path: ['lines'] }
  )
  .refine(
    (data) => data.type !== 'STOCK_IN' || Boolean(data.receiptNumber),
    { message: 'Receipt number is required for goods receipt', path: ['receiptNumber'] }
  )
  .refine(
    (data) => data.type !== 'STOCK_OUT' || data.lines.every((line) => line.quantity >= 0.001),
    { message: 'Each stock line needs a quantity', path: ['lines'] }
  )
  .refine(
    (data) => data.type !== 'STOCK_IN' || data.lines.every((line) => line.quantity >= 0.001 || (line.billQuantity ?? line.quantity) >= 0.001),
    { message: 'Each receipt line needs a received or billed quantity', path: ['lines'] }
  )
  .refine(
    (data) => {
      if (data.type !== 'STOCK_OUT') return true;
      if (data.isDeliveryNote && data.deliveryType === 'SUBCONTRACT') return true;
      return data.lines.every((line) => Boolean(line.warehouseId?.trim()));
    },
    { message: 'Warehouse is required for every stock line', path: ['lines'] }
  )
  .refine(
    (data) => {
      if (!data.isDeliveryNote || data.deliveryType !== 'SUBCONTRACT' || data.lines.length === 0) return true;
      if (!data.supplierId?.trim()) return false;
      return data.lines.every((line) => {
        const src = line.warehouseId?.trim() || data.sourceWarehouseId?.trim();
        const tgt = line.targetWarehouseId?.trim() || data.targetWarehouseId?.trim();
        return Boolean(src && tgt && src !== tgt);
      });
    },
    {
      message:
        'Supplier and per-line source/transit warehouses are required for subcontract delivery notes',
      path: ['lines'],
    }
  )
  .refine(
    (data) => {
      if (!data.isDeliveryNote || data.deliveryType !== 'DISPATCH') return true;
      if (data.lines.length === 0) return true;
      return Boolean(data.jobId?.trim());
    },
    { message: 'Job is required for dispatch delivery notes with materials', path: ['jobId'] }
  );

const ENTRY_CHANGED_MESSAGE = 'This entry was already changed or deleted. Refresh the page and check it again.';

/**
 * Saving an entry replaces the stock lines the user had open. When someone saved it since, those lines are gone and
 * the new ones would be posted on top of the other save, so the stock and its journal entry would count twice.
 */
async function assertEntryUnchanged(
  tx: Prisma.TransactionClient,
  companyId: string,
  transactionIds: string[],
  deliveryNoteId: string | null,
) {
  if (deliveryNoteId) {
    await tx.$queryRaw`SELECT id FROM "DeliveryNote" WHERE id = ${deliveryNoteId} AND "companyId" = ${companyId} FOR UPDATE`;
    const added = await tx.transaction.findFirst({
      where: { companyId, deliveryNoteId, type: 'STOCK_OUT', id: { notIn: transactionIds } },
      select: { id: true },
    });
    if (added) throw new Error(ENTRY_CHANGED_MESSAGE);
  }
  if (transactionIds.length === 0) return;
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "Transaction"
    WHERE "companyId" = ${companyId} AND id IN (${Prisma.join(transactionIds)})
    ORDER BY id
    FOR UPDATE
  `;
  if (rows.length !== transactionIds.length) throw new Error(ENTRY_CHANGED_MESSAGE);
}

type ReceiptLine = z.infer<typeof LineSchema> & { currencyUnitCost?: number };

/** A supplier bill in another currency: its lines and VAT in the company's default currency. */
async function receiptLinesInBase(
  companyId: string,
  sent: { code: string; rate: string; base: string },
  lines: ReceiptLine[],
  includeTax: boolean,
): Promise<{ error: string } | { lines: ReceiptLine[]; foreignBill?: { currencyCode: string; exchangeRate: string; taxFils: number } }> {
  const currency = cleanDocumentCurrency(sent) ?? AED_DOCUMENT;
  const problem = documentCurrencyProblem(currency, await companyCurrency(prisma, companyId));
  if (problem) return { error: problem };
  const rate = documentRate({ currency });
  if (!isForeign(currency) || rate == null) return { lines };
  const hundredths = includeTax ? await readVatHundredths(prisma, companyId) : 0;
  const { unitCosts, taxFils } = receiptInBase({
    lines: lines.map((line) => ({ billQuantity: line.billQuantity ?? line.quantity, unitCost: line.unitCost ?? 0 })),
    vat: (subtotalMinor) => (includeTax ? vatFils(subtotalMinor, hundredths) : 0),
    decimals: documentDecimals({ currency }),
    rate,
  });
  return {
    // Without a unit cost the material's own price is used, and that is in the default currency already.
    lines: lines.map((line, index) => (line.unitCost == null ? line : { ...line, unitCost: unitCosts[index], currencyUnitCost: line.unitCost })),
    foreignBill: { currencyCode: currency.code, exchangeRate: String(rate), taxFils },
  };
}

export const maxDuration = 120;

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);

  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const body = await req.json();
  const parsed = BatchSchema.safeParse(body);
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message ?? 'Validation error', 422);

  const {
    type,
    lines: sentLines,
    receiptNumber,
    lpoNumber,
    localPurchaseOrderId,
    supplierInvoiceNumber,
    jobId,
    supplier,
    supplierId,
    overrideReason,
    notes,
    baseNotes,
    deliveryNoteCustomItems,
    date,
    isDeliveryNote,
    deliveryNoteNumber: requestedDeliveryNoteNumber,
    deliveryContactPerson,
    deliveryType,
    sourceWarehouseId,
    targetWarehouseId,
    referenceJobId,
    existingTransactionIds,
    existingDeliveryNoteId,
    billAmount,
    includeTax,
    taxAmount,
    warehouseId,
    materialUpdates: _materialUpdates,
  } = parsed.data;

  // Permission check
  if (type === 'STOCK_IN') {
    if (!session.user.isSuperAdmin && !session.user.permissions.includes('transaction.stock_in')) {
      return errorResponse('Forbidden', 403);
    }
  } else if (type === 'STOCK_OUT') {
    if (!session.user.isSuperAdmin && !session.user.permissions.includes('transaction.stock_out')) {
      return errorResponse('Forbidden', 403);
    }
  }

  if (date) {
    const latestDay = type === 'STOCK_IN' ? dubaiTodayYmd() : dubaiTomorrowYmd();
    const dateMessage = type === 'STOCK_IN' ? EARLIER_OR_TODAY_MESSAGE : THROUGH_TOMORROW_MESSAGE;
    if (documentDateProblem(date, latestDay, dateMessage)) return errorResponse(dateMessage, 422);
  }

  const txDate = date ? new Date(date) : new Date();
  const companyId = session.user.activeCompanyId;
  const actorName = session.user.name || session.user.email || session.user.id || null;

  if (supplierId) {
    const supOk = await prisma.supplier.findFirst({
      where: { id: supplierId, companyId },
      select: { id: true },
    });
    if (!supOk) return errorResponse('Supplier not found', 422);
  }

  if (type === 'STOCK_IN') {
    if (!supplierId?.trim()) {
      return errorResponse('Supplier is required. Search and select a supplier before posting.', 422);
    }
    if (!supplierInvoiceNumber?.trim()) {
      return errorResponse('Supplier invoice number is required. Enter the vendor invoice reference.', 422);
    }
    if (localPurchaseOrderId) {
      const draft = await prisma.localPurchaseOrder.findFirst({ where: { id: localPurchaseOrderId, companyId, isDraft: true }, select: { id: true } });
      if (draft) return errorResponse('This LPO is still a draft. Submit it before receiving goods.', 422);
    }
  }

  const converted = type === 'STOCK_IN' && parsed.data.currency
    ? await receiptLinesInBase(companyId, parsed.data.currency, sentLines, includeTax === true)
    : { lines: sentLines };
  if ('error' in converted) return errorResponse(converted.error, 422);
  const lines: ReceiptLine[] = converted.lines;
  const foreignBill = 'foreignBill' in converted ? converted.foreignBill : undefined;

  try {
    const actorFields = buildTransactionActorFields(session.user);
    let dispatchLinesBeforeSnapshot: DispatchRevisionLine[] | null = null;
    if (type === 'STOCK_OUT' && jobId?.trim() && existingTransactionIds && existingTransactionIds.length > 0) {
      try {
        dispatchLinesBeforeSnapshot = await buildDispatchRevisionLinesFromStockOutIds(
          prisma,
          companyId,
          existingTransactionIds
        );
      } catch (snapErr) {
        console.error('Dispatch revision: could not snapshot lines before update', snapErr);
      }
    }

    await ensureAccountingDefaults(prisma, companyId);
    const result = await prisma.$transaction(async (tx) => {
      const created: string[] = [];
      const materialCostById = new Map<string, ReceiptInventoryPrice>();
      let preservedSignedCopy:
        | {
            signedCopyUrl: string | null;
          }
        | null = null;

      let activeDeliveryNoteId: string | null = null;
      let reportedDeliveryNoteNumber: number | null = null;
      let deliveryNoteNotes = notes;
      let linkStockOutAsDispatch = false;
      const postDispatchExpense = type === 'STOCK_OUT' && deliveryType !== 'SUBCONTRACT';
      let expensePoster: ReturnType<typeof createDispatchExpensePoster> | null = null;
      const dispatchExpense = () => {
        if (!expensePoster) {
          expensePoster = createDispatchExpensePoster(tx, {
            companyId,
            userId: session.user.id ?? null,
            entryDate: txDate,
          });
        }
        return expensePoster;
      };

      await assertEntryUnchanged(
        tx,
        companyId,
        [...new Set(existingTransactionIds ?? [])],
        type === 'STOCK_OUT' && isDeliveryNote && deliveryType !== 'SUBCONTRACT' ? existingDeliveryNoteId?.trim() || null : null,
      );
      if (type === 'STOCK_IN' && receiptNumber) {
        // A receipt with a price is refused by its vendor bill. Without a price there is no bill, so check the number itself.
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`receipt:${companyId}:${receiptNumber}`}, 0))::text`;
        const used = await tx.stockBatch.findFirst({ where: { companyId, receiptNumber }, select: { id: true } });
        if (used) throw new Error(`Receipt number ${receiptNumber} is already saved. Check it in the goods receipt list.`);
      }

      if (type === 'STOCK_OUT' && isDeliveryNote && existingTransactionIds && existingTransactionIds.length > 0) {
        const firstExisting = await tx.transaction.findFirst({
          where: { id: { in: existingTransactionIds }, companyId },
          select: {
            deliveryNote: { select: { id: true, number: true } },
          },
          orderBy: { createdAt: 'asc' },
        });
        if (firstExisting?.deliveryNote) {
          activeDeliveryNoteId = firstExisting.deliveryNote.id;
          reportedDeliveryNoteNumber = firstExisting.deliveryNote.number;
          await tx.deliveryNote.update({
            where: { id: firstExisting.deliveryNote.id },
            data: { jobId: jobId?.trim() || null, date: txDate },
          });
        }
      }

      if (
        type === 'STOCK_OUT' &&
        isDeliveryNote &&
        existingDeliveryNoteId?.trim() &&
        !activeDeliveryNoteId
      ) {
        const dnRow = await tx.deliveryNote.findFirst({
          where: { id: existingDeliveryNoteId.trim(), companyId },
          select: { id: true, number: true },
        });
        if (dnRow) {
          activeDeliveryNoteId = dnRow.id;
          reportedDeliveryNoteNumber = dnRow.number;
          await tx.deliveryNote.update({
            where: { id: dnRow.id },
            data: {
              deliveryType: deliveryType ?? 'DISPATCH',
              jobId: deliveryType === 'SUBCONTRACT' ? null : jobId?.trim() || null,
              date: txDate,
              supplierId: deliveryType === 'SUBCONTRACT' ? supplierId?.trim() || null : null,
              sourceWarehouseId: deliveryType === 'SUBCONTRACT' ? sourceWarehouseId?.trim() || null : null,
              targetWarehouseId: deliveryType === 'SUBCONTRACT' ? targetWarehouseId?.trim() || null : null,
              referenceJobId: deliveryType === 'SUBCONTRACT' ? referenceJobId?.trim() || null : null,
            },
          });
        }
      }

      // A worksheet save must not rewrite the delivery note's stock-out. That would
      // detach the note and post the same quantity again.
      if (
        type === 'STOCK_OUT' &&
        !isDeliveryNote &&
        existingTransactionIds &&
        existingTransactionIds.length > 0
      ) {
        const protectedRows = await tx.transaction.findMany({
          where: { id: { in: existingTransactionIds }, companyId },
          select: { isDeliveryNote: true, deliveryNoteId: true },
        });
        if (protectedRows.some((row) => isDeliveryNoteStockMovement(row))) {
          throw new Error('Delivery note stock lines can only be changed from the delivery note.');
        }
      }

      // Delete existing transactions and reverse stock if updating
      if (existingTransactionIds && existingTransactionIds.length > 0) {
        await assertNotInvoiceStock(tx, companyId, existingTransactionIds);
        await tx.stockExceptionApproval.deleteMany({
          where: {
            companyId,
            exceptionType: 'DISPATCH_OVERRIDE',
            referenceId: {
              in: existingTransactionIds,
            },
          },
        });

        const existingTxns = await tx.transaction.findMany({
          where: { id: { in: existingTransactionIds }, companyId },
          include: { batchesUsed: true },
        });
        const existingTxnById = new Map(existingTxns.map((txn) => [txn.id, txn]));
        const stockOutIds = existingTxns
          .filter((txn) => txn.type === 'STOCK_OUT')
          .map((txn) => txn.id);
        const returnTxnsByParentId = new Map<
          string,
          Prisma.TransactionGetPayload<{ include: { batchesUsed: true } }>[]
        >();

        if (stockOutIds.length > 0) {
          const linkedReturns = await tx.transaction.findMany({
            where: { parentTransactionId: { in: stockOutIds } },
            include: { batchesUsed: true },
          });
          for (const returnTxn of linkedReturns) {
            const parentId = returnTxn.parentTransactionId;
            if (!parentId) continue;
            const bucket = returnTxnsByParentId.get(parentId) ?? [];
            bucket.push(returnTxn);
            returnTxnsByParentId.set(parentId, bucket);
          }
        }

        for (const txnId of existingTransactionIds) {
          const existingTxn = existingTxnById.get(txnId);

          if (existingTxn) {
            if (!preservedSignedCopy && existingTxn.signedCopyUrl) {
              preservedSignedCopy = {
                signedCopyUrl: existingTxn.signedCopyUrl,
              };
            }
            if (existingTxn.type === 'STOCK_OUT' && stockOutCountsAsDispatch(existingTxn.meta)) {
              linkStockOutAsDispatch = true;
            }
            // Reverse stock impact
            if (existingTxn.type === 'STOCK_OUT') {
              // STOCK_OUT reduced stock, so add it back
              await tx.material.update({
                where: { id: existingTxn.materialId },
                data: {
                  currentStock: {
                    increment: existingTxn.quantity,
                  },
                },
              });
              const reversalWarehouse = await resolveEffectiveWarehouse(tx, {
                companyId,
                materialId: existingTxn.materialId,
                warehouseId: existingTxn.warehouseId,
              });
              await applyMaterialWarehouseDelta(
                tx,
                companyId,
                existingTxn.materialId,
                reversalWarehouse.warehouseId,
                decimalToNumberOrZero(existingTxn.quantity)
              );

              // Restore batch quantities if FIFO data exists
              if (existingTxn.batchesUsed && existingTxn.batchesUsed.length > 0) {
                await restoreTransactionBatchQuantities(
                  tx,
                  normalizeTransactionBatchLinks(existingTxn.batchesUsed)
                );
              }
            } else if (existingTxn.type === 'STOCK_IN') {
              // STOCK_IN increased stock, so reduce it
              await tx.material.update({
                where: { id: existingTxn.materialId },
                data: {
                  currentStock: {
                    increment: -existingTxn.quantity,
                  },
                },
              });
              const reversalWarehouse = await resolveEffectiveWarehouse(tx, {
                companyId,
                materialId: existingTxn.materialId,
                warehouseId: existingTxn.warehouseId,
              });
              await applyMaterialWarehouseDelta(
                tx,
                companyId,
                existingTxn.materialId,
                reversalWarehouse.warehouseId,
                -decimalToNumberOrZero(existingTxn.quantity)
              );
            }

            // Delete any linked RETURN transactions
            if (existingTxn.type === 'STOCK_OUT') {
              const returnTxns = returnTxnsByParentId.get(existingTxn.id) ?? [];

              for (const returnTxn of returnTxns) {
                // Reverse RETURN stock impact
                await tx.material.update({
                  where: { id: returnTxn.materialId },
                  data: {
                    currentStock: {
                      increment: -returnTxn.quantity,
                    },
                  },
                });
                const returnWarehouse = await resolveEffectiveWarehouse(tx, {
                  companyId,
                  materialId: returnTxn.materialId,
                  warehouseId: returnTxn.warehouseId,
                });
                await applyMaterialWarehouseDelta(
                  tx,
                  companyId,
                  returnTxn.materialId,
                  returnWarehouse.warehouseId,
                  -decimalToNumberOrZero(returnTxn.quantity)
                );

                if (returnTxn.batchesUsed && returnTxn.batchesUsed.length > 0) {
                  await consumeTransactionBatchQuantities(
                    tx,
                    normalizeTransactionBatchLinks(returnTxn.batchesUsed),
                    'Stock changed while removing a linked return. Please refresh and submit again.'
                  );
                }

                await reverseDispatchExpenseJournal(tx, {
                  companyId,
                  userId: session.user.id ?? null,
                  returnId: returnTxn.id,
                });
                // Delete the RETURN transaction (cascade will remove batchesUsed)
                await tx.transaction.delete({
                  where: { id: returnTxn.id },
                });
              }
            }

            if (existingTxn.type === 'STOCK_OUT') {
              await reverseDispatchExpenseJournal(tx, {
                companyId,
                userId: session.user.id ?? null,
                stockOutId: existingTxn.id,
              });
            }

            // Delete the transaction (cascade will remove batchesUsed)
            await tx.transaction.delete({
              where: { id: txnId },
            });
          }
        }
      }

      if (
        type === 'STOCK_OUT' &&
        isDeliveryNote &&
        activeDeliveryNoteId &&
        requestedDeliveryNoteNumber != null &&
        requestedDeliveryNoteNumber !== reportedDeliveryNoteNumber
      ) {
        await assertDeliveryNoteNumberAvailable(
          tx,
          companyId,
          requestedDeliveryNoteNumber,
          activeDeliveryNoteId
        );
        await tx.deliveryNote.update({
          where: { id: activeDeliveryNoteId },
          data: { number: requestedDeliveryNoteNumber },
        });
        reportedDeliveryNoteNumber = requestedDeliveryNoteNumber;
      }

      // A delivery note is created only from the delivery-note form. A worksheet dispatch
      // leaves isDeliveryNote unset, so it never inserts a delivery note.
      if (type === 'STOCK_OUT' && isDeliveryNote && !activeDeliveryNoteId) {
        const assignedNumber =
          requestedDeliveryNoteNumber != null
            ? requestedDeliveryNoteNumber
            : await getNextDeliveryNoteNumber(tx, companyId);
        await assertDeliveryNoteNumberAvailable(tx, companyId, assignedNumber);
        const dnRow = await tx.deliveryNote.create({
          data: {
            companyId,
            number: assignedNumber,
            deliveryType: deliveryType ?? 'DISPATCH',
            jobId: deliveryType === 'SUBCONTRACT' ? null : jobId?.trim() || null,
            date: txDate,
            materialDispatchSkipped: lines.length === 0,
            supplierId: deliveryType === 'SUBCONTRACT' ? supplierId?.trim() || null : null,
            sourceWarehouseId: deliveryType === 'SUBCONTRACT' ? sourceWarehouseId?.trim() || null : null,
            targetWarehouseId: deliveryType === 'SUBCONTRACT' ? targetWarehouseId?.trim() || null : null,
            referenceJobId: deliveryType === 'SUBCONTRACT' ? referenceJobId?.trim() || null : null,
            transitStatus: null,
            createdByUserId: actorFields.performedByUserId,
            createdByName: actorFields.performedByName,
          },
        });
        activeDeliveryNoteId = dnRow.id;
        reportedDeliveryNoteNumber = dnRow.number;
      }

      if (type === 'STOCK_OUT' && isDeliveryNote && reportedDeliveryNoteNumber != null) {
        deliveryNoteNotes = replaceDeliveryNoteNumberInNotes(deliveryNoteNotes, reportedDeliveryNoteNumber);
      }
      if (type === 'STOCK_OUT' && isDeliveryNote && deliveryContactPerson !== undefined) {
        deliveryNoteNotes = replaceDeliveryNoteContactInNotes(deliveryNoteNotes, deliveryContactPerson);
      }

      // If no lines (custom items only delivery note), skip transaction creation and return early
      if (lines.length === 0) {
        if (type === 'STOCK_OUT' && isDeliveryNote && activeDeliveryNoteId) {
          await applyDeliveryNoteStructuredFields(tx, activeDeliveryNoteId, {
            materialDispatchSkipped: true,
            baseNotes,
            deliveryNoteCustomItems,
            deliveryContactPerson,
            deliveryType,
            supplierId: deliveryType === 'SUBCONTRACT' ? supplierId ?? null : null,
            sourceWarehouseId: deliveryType === 'SUBCONTRACT' ? sourceWarehouseId ?? null : null,
            targetWarehouseId: deliveryType === 'SUBCONTRACT' ? targetWarehouseId ?? null : null,
            referenceJobId: deliveryType === 'SUBCONTRACT' ? referenceJobId ?? null : null,
            transitStatus: null,
          });
        }
        return {
          created: 0,
          ids: [],
          billAmount,
          includeTax,
          taxAmount,
          deliveryNoteNumber: reportedDeliveryNoteNumber,
          deliveryNoteId: activeDeliveryNoteId,
        };
      }

      if (type === 'STOCK_OUT' && isDeliveryNote && deliveryType === 'SUBCONTRACT' && activeDeliveryNoteId) {
        const existingMaterialLineCount = await tx.deliveryNoteMaterialLine.count({
          where: { deliveryNoteId: activeDeliveryNoteId },
        });
        if (existingMaterialLineCount > 0) {
          await reverseSubcontractIssue(tx, {
            companyId,
            deliveryNoteId: activeDeliveryNoteId,
            sessionUser: session.user,
            date: txDate,
          });
        }

        await applyDeliveryNoteStructuredFields(tx, activeDeliveryNoteId, {
          materialDispatchSkipped: false,
          baseNotes,
          deliveryNoteCustomItems,
          deliveryContactPerson,
          deliveryType: 'SUBCONTRACT',
          supplierId: supplierId ?? null,
          sourceWarehouseId: sourceWarehouseId ?? null,
          targetWarehouseId: targetWarehouseId ?? null,
          referenceJobId: referenceJobId ?? null,
        });

        const defaultSource =
          sourceWarehouseId?.trim() || lines.find((line) => line.warehouseId?.trim())?.warehouseId?.trim() || '';
        const defaultTarget =
          targetWarehouseId?.trim() ||
          lines.find((line) => line.targetWarehouseId?.trim())?.targetWarehouseId?.trim() ||
          '';

        await issueSubcontractDeliveryNote(tx, {
          companyId,
          deliveryNoteId: activeDeliveryNoteId,
          sourceWarehouseId: defaultSource,
          targetWarehouseId: defaultTarget,
          lines: lines.map((line) => ({
            materialId: line.materialId,
            quantity: line.quantity,
            quantityUomId: line.quantityUomId,
            sourceWarehouseId: line.warehouseId?.trim() || defaultSource,
            targetWarehouseId: line.targetWarehouseId?.trim() || defaultTarget,
          })),
          notes: deliveryNoteNotes,
          date: txDate,
          sessionUser: session.user,
        });

        return {
          created: 0,
          ids: [],
          billAmount,
          includeTax,
          taxAmount,
          signedCopyUrl: preservedSignedCopy?.signedCopyUrl ?? null,
          deliveryNoteNumber: reportedDeliveryNoteNumber,
          deliveryNoteId: activeDeliveryNoteId,
        };
      }

      const isExistingDeliveryNote =
        (existingTransactionIds?.length ?? 0) > 0 || Boolean(existingDeliveryNoteId?.trim());
      let companyCreatesDispatch = false;
      if (
        !linkStockOutAsDispatch &&
        type === 'STOCK_OUT' &&
        isDeliveryNote &&
        deliveryType === 'DISPATCH' &&
        !isExistingDeliveryNote &&
        lines.length > 0
      ) {
        const companyRow = await tx.company.findUnique({
          where: { id: companyId },
          select: { operationalSettings: true },
        });
        companyCreatesDispatch = readCompanyOperationalSettings(
          companyRow?.operationalSettings
        ).deliveryNoteCreatesDispatch;
      }
      linkStockOutAsDispatch = shouldLinkNewDeliveryNoteAsDispatch({
        alreadyLinked: linkStockOutAsDispatch,
        type,
        isDeliveryNote: Boolean(isDeliveryNote),
        deliveryType,
        isExistingDeliveryNote,
        lineCount: lines.length,
        companySetting: companyCreatesDispatch,
      });

      // Process each line item
      const receiptBillLines: Array<{ quantity: number; unitCost: number; billQuantity?: number }> = [];

      for (const line of lines) {
        const mat = await tx.material.findUnique({
          where: { id: line.materialId },
        });

        if (!mat) throw new Error(`Material ${line.materialId} not found`);

        const baseQuantity = await resolveQuantityToBase(tx, line.materialId, line.quantity, line.quantityUomId);
        const returnQtyInput = line.returnQty && line.returnQty > 0 ? line.returnQty : 0;
        const returnBase =
          returnQtyInput > 0
            ? await resolveQuantityToBase(tx, line.materialId, returnQtyInput, line.quantityUomId)
            : 0;
        if (returnBase > baseQuantity) {
          throw new Error(`Return quantity cannot exceed dispatch quantity for ${mat.name}`);
        }
        const effectiveWarehouse = await resolveEffectiveWarehouse(tx, {
          companyId,
          materialId: line.materialId,
          warehouseId: line.warehouseId ?? warehouseId,
        });
        const warehouseStockRow = await tx.materialWarehouseStock.findUnique({
          where: {
            companyId_materialId_warehouseId: {
              companyId,
              materialId: line.materialId,
              warehouseId: effectiveWarehouse.warehouseId,
            },
          },
          select: {
            currentStock: true,
          },
        });
        const currentWarehouseStock = decimalToNumberOrZero(warehouseStockRow?.currentStock);

        if (type === 'STOCK_OUT') {
          const fallbackUnitCost = decimalToNumberOrZero(mat.unitCost);
          const canGoNegative = mat.allowNegativeConsumption;

          // FIFO consumption
          let batches = await tx.stockBatch.findMany({
            where: {
              companyId,
              materialId: line.materialId,
              warehouseId: effectiveWarehouse.warehouseId,
              quantityAvailable: {
                gt: 0,
              },
            },
            orderBy: FIFO_BATCH_ORDER,
          });

          // If no batches exist but warehouse stock > 0, create an opening batch for that warehouse.
          if (batches.length === 0 && currentWarehouseStock > 0) {
            const unitCost = decimalToNumberOrZero(mat.unitCost);
            const totalCost = currentWarehouseStock * unitCost;
            const openingBatch = await tx.stockBatch.create({
              data: {
                companyId,
                materialId: line.materialId,
                warehouseId: effectiveWarehouse.warehouseId,
                batchNumber: `OPENING-${line.materialId}-${Date.now()}`,
                quantityReceived: currentWarehouseStock,
                quantityAvailable: currentWarehouseStock,
                unitCost: unitCost,
                totalCost: totalCost,
                receivedDate: new Date('2020-01-01'), // Historical date
                supplier: 'Opening Balance',
                notes: 'Auto-created opening balance for pre-FIFO warehouse stock',
              },
            });
            batches = [openingBatch];
          }

          if (!canGoNegative && (batches.length === 0 || currentWarehouseStock < baseQuantity)) {
            throw new Error(
              `Insufficient stock for ${mat.name} in ${effectiveWarehouse.warehouseName}. Available: ${currentWarehouseStock}`
            );
          }

          const availableFromBatches = batches.reduce((sum, batch) => sum + decimalToNumberOrZero(batch.quantityAvailable), 0);
          const quantityFromBatches = canGoNegative ? Math.min(baseQuantity, availableFromBatches) : baseQuantity;
          const shortfallQuantity = Math.max(0, baseQuantity - quantityFromBatches);

          if (canGoNegative && shortfallQuantity > 0.0005 && !overrideReason?.trim()) {
            throw new Error(
              `Override reason is required for ${mat.name} because the dispatch exceeds available FIFO stock in ${effectiveWarehouse.warehouseName}.`
            );
          }

          const fifoResult =
            quantityFromBatches > 0
              ? calculateFIFOConsumption(
                  batches.map((b) => ({
                    id: b.id,
                    batchNumber: b.batchNumber,
                    quantityAvailable: decimalToNumberOrZero(b.quantityAvailable),
                    unitCost: decimalToNumberOrZero(b.unitCost),
                    receivedDate: b.receivedDate,
                  })),
                  quantityFromBatches
                )
              : {
                  totalCost: 0,
                  averageCost: 0,
                  batchesUsed: [],
                };

          if (!canGoNegative && fifoResult.batchesUsed.length === 0) {
            throw new Error(`Cannot fulfill ${baseQuantity} units of ${mat.name}`);
          }

          const totalCost = movementCost(mat.stockType, fifoResult.totalCost + shortfallQuantity * fallbackUnitCost);
          const averageCost = baseQuantity > 0 ? totalCost / baseQuantity : 0;

          // Update batch quantities and create TransactionBatch entries
          const batchLinkData: TransactionBatchLinkInput[] = [];
          for (const batchUsed of fifoResult.batchesUsed) {
            // batchUsed.batchId is already the Prisma string ID from FIFO calculation
            const prismaId = batchUsed.batchId.toString();
            batchLinkData.push({
              batchNumber: batchUsed.batchNumber,
              quantityFromBatch: batchUsed.quantityFromBatch,
              unitCost: movementCost(mat.stockType, batchUsed.unitCost),
              costAmount: movementCost(mat.stockType, batchUsed.costAmount),
              batchId: prismaId,
            });
          }
          await consumeTransactionBatchQuantities(
            tx,
            batchLinkData,
            `Stock changed while dispatching ${mat.name}. Please refresh and submit again.`
          );

          // Update material stock
          if (canGoNegative) {
            await tx.material.update({
              where: { id: line.materialId },
              data: {
                currentStock: {
                  decrement: baseQuantity,
                },
              },
            });
          } else {
            const stockUpdateResult = await tx.material.updateMany({
              where: {
                id: line.materialId,
                currentStock: {
                  gte: toStockQtyDecimal(baseQuantity),
                },
              },
              data: {
                currentStock: {
                  decrement: toStockQtyDecimal(baseQuantity),
                },
              },
            });
            if (stockUpdateResult.count === 0) {
              throw new Error(
                `Insufficient stock for ${mat.name}. Stock changed by another user; refresh and retry.`
              );
            }
          }
          await applyMaterialWarehouseDelta(
            tx,
            companyId,
            line.materialId,
            effectiveWarehouse.warehouseId,
            -baseQuantity
          );

          // Create STOCK_OUT transaction with FIFO data
          const stockOutTxn = await tx.transaction.create({
            data: {
              companyId,
              type: 'STOCK_OUT',
              materialId: line.materialId,
              warehouseId: effectiveWarehouse.warehouseId,
              quantity: baseQuantity,
              jobId: jobId || null,
              totalCost,
              averageCost,
              notes: buildStockOutOverrideNote(deliveryNoteNotes, overrideReason),
              isDeliveryNote: isDeliveryNote || false,
              ...(isDeliveryNote && activeDeliveryNoteId
                ? { deliveryNoteId: activeDeliveryNoteId }
                : {}),
              ...(linkStockOutAsDispatch && isDeliveryNote ? { meta: { countsAsDispatch: true } } : {}),
              signedCopyUrl: preservedSignedCopy && created.length === 0 ? preservedSignedCopy.signedCopyUrl : null,
              date: txDate,
              ...actorFields,
            },
          });

          if (overrideReason?.trim()) {
            const isAutoApproved = Boolean(session.user.isSuperAdmin);
            await upsertStockExceptionApproval(tx, {
              companyId,
              exceptionType: 'DISPATCH_OVERRIDE',
              referenceId: stockOutTxn.id,
              referenceNumber: stockOutTxn.id,
              reason: overrideReason.trim(),
              createdById: session.user.id ?? null,
              createdByName: actorName,
              status: isAutoApproved ? 'APPROVED' : 'PENDING',
              decidedById: isAutoApproved ? (session.user.id ?? null) : null,
              decidedByName: isAutoApproved ? actorName : null,
              decidedAt: isAutoApproved ? txDate : null,
              decisionNote: isAutoApproved
                ? 'Auto-approved because override was posted by super admin.'
                : null,
            });
          }

          // Create TransactionBatch junction entries
          await createTransactionBatchRecords(tx, stockOutTxn.id, batchLinkData);

          if (postDispatchExpense) {
            await dispatchExpense().postStockOut(stockOutTxn.id, line.materialId, totalCost);
          }

          created.push(stockOutTxn.id);

          // Create RETURN transaction if returnQty provided
          if (returnBase > 0) {
            // Re-add returned quantity to stock
            await tx.material.update({
              where: { id: line.materialId },
              data: {
                currentStock: {
                  increment: returnBase,
                },
              },
            });
            await applyMaterialWarehouseDelta(
              tx,
              companyId,
              line.materialId,
              effectiveWarehouse.warehouseId,
              returnBase
            );

            const returnTxn = await tx.transaction.create({
              data: {
                companyId,
                type: 'RETURN',
                materialId: line.materialId,
                warehouseId: effectiveWarehouse.warehouseId,
                quantity: returnBase,
                jobId: jobId || null,
                parentTransactionId: stockOutTxn.id,
                ...(isDeliveryNote && activeDeliveryNoteId
                  ? { deliveryNoteId: activeDeliveryNoteId }
                  : {}),
                notes: deliveryNoteNotes ? `Return: ${deliveryNoteNotes}` : 'Return',
                date: txDate,
                ...actorFields,
              },
            });

            const { returnLinks, syntheticBatch } = buildReturnBatchLinks(
              stockOutTxn.id,
              line.materialId,
              effectiveWarehouse.warehouseId,
              txDate,
              returnBase,
              batchLinkData,
              averageCost || fallbackUnitCost,
              notes || null
            );

            if (returnLinks.length > 0) {
              await restoreTransactionBatchQuantities(tx, returnLinks);
              await createTransactionBatchRecords(tx, returnTxn.id, returnLinks);
            }

            if (syntheticBatch) {
              const createdReturnBatch = await tx.stockBatch.create({
                data: {
                  companyId,
                  ...syntheticBatch,
                },
              });
              await tx.transactionBatch.create({
                data: {
                  transactionId: returnTxn.id,
                  batchId: createdReturnBatch.id,
                  batchNumber: createdReturnBatch.batchNumber,
                  quantityFromBatch: syntheticBatch.quantityReceived,
                  unitCost: movementCost(mat.stockType, syntheticBatch.unitCost),
                  costAmount: movementCost(mat.stockType, syntheticBatch.totalCost),
                },
              });
            }

            if (postDispatchExpense) {
              const returnCost =
                returnLinks.reduce((sum, link) => sum + link.costAmount, 0) + (syntheticBatch?.totalCost ?? 0);
              await dispatchExpense().postReturn(returnTxn.id, line.materialId, returnCost, totalCost);
            }

            created.push(returnTxn.id);
          }
        } else {
          // STOCK_IN: create batch and transaction (unitCost on line = per line UOM when quantityUomId set)
          let unitCostPerBase = decimalToNumber(line.unitCost) ?? decimalToNumberOrZero(mat.unitCost);
          let purchaseFactor = 1;
          let purchaseUnitName: string | null = null;
          if (line.quantityUomId && line.unitCost != null && line.unitCost > 0) {
            purchaseFactor = await resolveFactorToBase(tx, line.materialId, line.quantityUomId);
            unitCostPerBase = line.unitCost / purchaseFactor;
            if (Math.abs(purchaseFactor - 1) > 1e-9) {
              const purchaseUom = await tx.materialUom.findUnique({
                where: { id: line.quantityUomId },
                select: { unit: { select: { name: true } } },
              });
              purchaseUnitName = purchaseUom?.unit.name ?? null;
            }
          }
          const batchData = createBatchData({
            materialId: line.materialId,
            quantity: baseQuantity,
            unitCost: unitCostPerBase,
            supplier,
            supplierId,
            receiptNumber,
            receivedDate: txDate,
            notes: notes?.trim() || undefined,
            meta: mergeStockBatchReceiptMeta(
              buildStockBatchReceiptLineMeta({
                quantityUomId: line.quantityUomId,
                displayQuantity: line.quantity,
                displayUnitCost: line.unitCost ?? null,
                currencyUnitCost: line.currencyUnitCost ?? null,
                billQuantity: line.billQuantity ?? line.quantity,
              }),
              buildStockBatchReceiptHeaderMeta({
                lpoNumber,
                localPurchaseOrderId,
                supplierInvoiceNumber,
                billAmount,
                includeTax,
                taxAmount,
                currencyCode: foreignBill?.currencyCode,
                exchangeRate: foreignBill?.exchangeRate,
              })
            ),
          });

          // Create StockBatch record
          await tx.stockBatch.create({
            data: {
              companyId,
              warehouseId: effectiveWarehouse.warehouseId,
              ...batchData,
            },
          });

          // Update material stock
          await tx.material.update({
            where: { id: line.materialId },
            data: {
              currentStock: {
                increment: baseQuantity,
              },
            },
          });
          await applyMaterialWarehouseDelta(
            tx,
            companyId,
            line.materialId,
            effectiveWarehouse.warehouseId,
            baseQuantity
          );

          // Capture unit cost updates (stored per base UOM) and apply once with price logging later.
          const linePrice = inventoryPriceFromReceiptLine({
            unitCost: decimalToNumber(line.unitCost),
            factorToBase: purchaseFactor,
            purchaseUnitName,
          });
          if (linePrice) {
            materialCostById.set(line.materialId, linePrice);
          }

          // Create STOCK_IN transaction
          const stockInTxn = await tx.transaction.create({
            data: {
              companyId,
              type: 'STOCK_IN',
              materialId: line.materialId,
              warehouseId: effectiveWarehouse.warehouseId,
              quantity: baseQuantity,
              notes: buildStockInReceiptNote(notes, receiptNumber),
              date: txDate,
              ...actorFields,
            },
          });

          created.push(stockInTxn.id);
          receiptBillLines.push({
            quantity: line.quantity,
            unitCost: line.unitCost ?? 0,
            billQuantity: line.billQuantity ?? line.quantity,
          });
        }
      }

      if (type === 'STOCK_IN' && receiptNumber && supplierId) {
        await writeStockInVatHeader(tx, companyId, receiptNumber, includeTax === true, foreignBill?.taxFils);
        await postReceiptVendorBill(tx, {
          companyId,
          userId: session.user.id ?? null,
          receiptNumber,
          supplierId,
          supplierName: supplier?.trim() || '',
          receivedDate: txDate,
          supplierInvoiceNumber: supplierInvoiceNumber ?? null,
          lines: receiptBillLines,
          includeTax: includeTax === true,
          taxAmount: taxAmount ?? null,
          headerBillAmount: billAmount ?? null,
        });
      }

      // The receipt line unit cost is the only price source. materialUpdates cannot replace it.
      if (materialCostById.size > 0) {
        for (const [materialId, linePrice] of materialCostById) {
          const currentPrice = linePrice.currentPrice;
          const material = await tx.material.findUnique({
            where: { id: materialId },
          });

          if (material) {
            const previousPrice = decimalToNumberOrZero(material.unitCost);

            // Only create log if price changed
            if (!decimalEqualsNullable(previousPrice, currentPrice)) {
              await tx.priceLog.create({
                data: {
                  companyId,
                  materialId,
                  previousPrice: previousPrice,
                  currentPrice: currentPrice,
                  source: 'bill',
                  changedBy: session.user.name || session.user.email || session.user.id,
                  notes: buildReceiptPriceLogNote(receiptNumber || 'N/A'),
                  timestamp: new Date(),
                  enteredPrice: linePrice.enteredPrice,
                  enteredUnit: linePrice.enteredUnit,
                },
              });
            }

            // Update material cost
            await tx.material.update({
              where: { id: materialId },
              data: {
                unitCost: currentPrice,
              },
            });

            await recalculateAssemblyAncestorsTx(
              tx,
              companyId,
              materialId,
              session.user.name || session.user.email || session.user.id
            );
          }
        }
      }

      if (type === 'STOCK_OUT' && isDeliveryNote && activeDeliveryNoteId) {
        await applyDeliveryNoteStructuredFields(tx, activeDeliveryNoteId, {
          materialDispatchSkipped: false,
          baseNotes,
          deliveryNoteCustomItems,
          deliveryContactPerson,
          deliveryType: 'DISPATCH',
          supplierId: null,
          sourceWarehouseId: null,
          targetWarehouseId: null,
          referenceJobId: null,
          transitStatus: null,
        });
      }

      return {
        created: created.length,
        ids: created,
        billAmount,
        includeTax,
        taxAmount,
        signedCopyUrl: preservedSignedCopy?.signedCopyUrl ?? null,
        deliveryNoteNumber: reportedDeliveryNoteNumber,
        deliveryNoteId: activeDeliveryNoteId,
      };
    }, heavyTransactionOptions);

    if (type === 'STOCK_OUT' && jobId?.trim() && deliveryType === 'DISPATCH') {
      try {
        const postingDateKey = postingDateKeyFromRequest(date, txDate);
        const linesAfter = await buildDispatchRevisionLinesFromStockOutIds(prisma, companyId, result.ids);
        const action =
          existingTransactionIds && existingTransactionIds.length > 0 ? ('UPDATE' as const) : ('CREATE' as const);
        await recordDispatchEntryRevision({
          companyId,
          jobId: jobId.trim(),
          postingDateKey,
          source: isDeliveryNote ? 'DELIVERY_NOTE' : 'WORKSHEET',
          action,
          actorUserId: session.user.id?.trim() || null,
          actorName: actorFields.performedByName ?? session.user.email ?? 'Unknown',
          linesBefore: action === 'UPDATE' ? dispatchLinesBeforeSnapshot : null,
          linesAfter,
          notesSnippet: notes?.trim().slice(0, 500) || null,
        });
      } catch (revErr) {
        console.error('Dispatch entry revision log failed:', revErr);
      }
    }

    if (result.signedCopyUrl && result.ids.length > 0 && jobId) {
      const folderId = await getEffectiveGoogleDriveRootFolderId();
      if (folderId) {
        try {
          const signedCopyDriveId = extractGoogleDriveFileId(result.signedCopyUrl);
          if (!signedCopyDriveId) {
            throw new Error('Unable to extract Drive file id from signed copy URL');
          }
          const job = await prisma.job.findUnique({
            where: { id: jobId },
            select: {
              id: true,
              jobNumber: true,
              customerId: true,
              customer: {
                select: {
                  id: true,
                  name: true,
                },
              },
            },
          });

          if (job) {
            const customerId = job.customer?.id || job.customerId || 'customer';
            const customerName = job.customer?.name || 'Customer';
            const fileName = buildSignedDeliveryNoteDriveFileName(
              formatDeliveryNoteDriveLabel(
                result.deliveryNoteNumber ?? resolveDeliveryNoteNumber(notes, null)
              ),
              job.jobNumber || 'JOB',
              result.ids[0],
            );

            await moveDriveFile(signedCopyDriveId, fileName, {
              companyId,
              rootFolderId: folderId,
              folderPath: [
                { key: 'drive-folder:customer-root', name: 'Customer' },
                {
                  key: `drive-folder:customer:${customerId}`,
                  name: buildCustomerDriveFolderName(customerName, customerId),
                },
                {
                  key: `drive-folder:job:${job.id}`,
                  name: buildJobDriveFolderName(job.jobNumber || 'JOB', job.id),
                },
              ],
            });
          }
        } catch (moveError) {
          console.error('Failed to move signed delivery note copy after save:', moveError);
        }
      }
    }

    publishLiveUpdate({
      companyId,
      channel: 'stock',
      entity: type === 'STOCK_IN' ? 'receipt' : 'dispatch',
      action: existingTransactionIds && existingTransactionIds.length > 0 ? 'updated' : 'created',
    });

    return successResponse(result, 201);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Batch failed';
    return errorResponse(message, 400);
  }
}
