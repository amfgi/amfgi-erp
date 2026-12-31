import { readQuotationCompanyInfo } from '@/lib/sales/quotationCompanyInfo';
import { sheetLetterheadUrl } from '@/lib/utils/companyLetterhead';
import { Prisma } from '@prisma/client';

import { prisma } from '@/lib/db/prisma';
import { highestIssuedLocalPurchaseOrderSerial, readDocumentSerialSettings } from '@/lib/sales/nextDocumentSerial';
import { formatDocumentNumber, salesYearCode } from '@/lib/sales/format';
import { nextSerialFromHighest } from '@/lib/sales/documentSerialSettings';
import { lpoChangeProblem, summarizeLpoLines, type LpoReceivedSlice } from '@/lib/stock/lpoBalance';
import { readVatHundredths } from '@/lib/accounting/companyVat';
import { splitFils } from '@/lib/accounting/stockLedger';
import { epsilonToFils, hundredthsToDecimalString, vatFils } from '@/lib/accounting/vatRate';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';
import { computeFactorToBase } from '@/lib/utils/materialUom';
import { parseReceiptCancellationMetadata } from '@/lib/utils/receiptCancellation';
import { parseReceiptLineMetadata } from '@/lib/utils/receiptLineMetadata';
import { draftLines } from '@/lib/stock/lpoDraftSheet';
import { linesFromLpoDocument, lpoSheetProblem, lpoTotals, readLpoDocument, type LpoDocument } from '@/lib/stock/lpoDocument';
import { companyCurrency, documentCurrencyProblem } from '@/lib/money/companyCurrency';
import { AED_DOCUMENT, documentDecimals, documentRate, isForeign, toBaseFils } from '@/lib/money/documentCurrency';

type Db = Prisma.TransactionClient | typeof prisma;

export class LpoError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export type LpoLineInput = {
  materialId: string;
  quantity: number;
  quantityUomId?: string | null;
  unitCost: number;
  warehouseId: string;
};

export type LpoWriteInput = {
  lpoNumber?: string | null;
  supplierId: string;
  orderDate: string;
  expectedDate?: string | null;
  notes?: string | null;
  includeTax?: boolean;
  taxAmount?: number | null;
  lines: LpoLineInput[];
  /** The A4 sheet. When sent, the lines, dates and VAT come from it and the sheet is kept as written. */
  document?: unknown;
  /** Turns a draft into a real LPO. Without it a draft is saved as it is, finished or not. */
  submit?: boolean;
};

/**
 * Reads the sheet when one is sent: its item rows become the lines, and its dates and VAT
 * replace the plain fields. Without a sheet the input is used as it is (older callers).
 */
async function fromSheet(companyId: string, input: LpoWriteInput): Promise<{ input: LpoWriteInput; document: LpoDocument | null; taxAmount?: number | null }> {
  if (input.document == null) return { input, document: null };
  const document = readLpoDocument(input.document);
  if (!document) throw new LpoError('The LPO sheet could not be read');
  const problem = lpoSheetProblem(document);
  if (problem) throw new LpoError(problem);
  if (!document.date) throw new LpoError('Order date is required');
  const currency = document.currency ?? AED_DOCUMENT;
  const currencyProblem = documentCurrencyProblem(currency, await companyCurrency(prisma, companyId));
  if (currencyProblem) throw new LpoError(currencyProblem);
  const lines = linesFromLpoDocument(document);
  const rate = documentRate(document);
  const foreign = isForeign(currency) && rate != null ? rate : null;
  return {
    document,
    // The sheet stays in its own currency. The saved lines and VAT are in the company's default one.
    ...(foreign != null ? {
      taxAmount: document.includeVat
        ? toBaseFils(lpoTotals(document, await readVatHundredths(prisma, companyId)).vatFils, documentDecimals(document), foreign) / 100
        : null,
    } : {}),
    input: {
      ...input,
      orderDate: document.date,
      expectedDate: document.expectedDate || null,
      includeTax: document.includeVat,
      lines: foreign != null ? lines.map((line) => ({ ...line, unitCost: line.unitCost / foreign })) : lines,
    },
  };
}

export type LpoStatusFilter = 'draft' | 'unprocessed' | 'processed' | 'all';

export function readLpoStatusFilter(value: string | null | undefined): LpoStatusFilter {
  return value === 'processed' || value === 'draft' || value === 'all' ? value : 'unprocessed';
}

type BatchSliceRow = {
  lpoId: string;
  materialId: string;
  quantityReceived: Prisma.Decimal;
  notes: string | null;
  receiptNumber: string | null;
  meta: Prisma.JsonValue;
};

function cleanText(value: string | null | undefined) {
  const trimmed = value?.trim() ?? '';
  return trimmed || null;
}

function parseDay(value: string, label: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new LpoError(`${label} is required`);
  return date;
}

function validateLines(lines: LpoLineInput[]) {
  if (!lines.length) throw new LpoError('Add at least one line item with material and quantity');
  const seen = new Set<string>();
  return lines.map((line, index) => {
    const materialId = line.materialId.trim();
    const warehouseId = line.warehouseId.trim();
    if (!materialId) throw new LpoError('Each line needs a material');
    if (seen.has(materialId)) throw new LpoError('Duplicate materials found. Merge them into one row.');
    seen.add(materialId);
    if (!Number.isFinite(line.quantity) || line.quantity <= 0) throw new LpoError('Each line needs a quantity');
    if (!warehouseId) throw new LpoError('Select a warehouse for each line');
    if (!Number.isFinite(line.unitCost) || line.unitCost < 0) throw new LpoError('Each line needs a unit cost');
    return {
      lineNo: index + 1,
      materialId,
      quantity: line.quantity,
      quantityUomId: cleanText(line.quantityUomId),
      unitCost: line.unitCost,
      warehouseId,
    };
  });
}

async function assertNumberFree(companyId: string, lpoNumber: string, exceptId?: string) {
  const existing = await prisma.localPurchaseOrder.findFirst({
    where: {
      companyId,
      lpoNumber: { equals: lpoNumber, mode: 'insensitive' },
      ...(exceptId ? { NOT: { id: exceptId } } : {}),
    },
    select: { id: true },
  });
  if (existing) throw new LpoError('That LPO number is already used', 409);
}

export async function assignNextLpoNumber(companyId: string) {
  const settings = await readDocumentSerialSettings(prisma, companyId);
  const prefix = settings.prefixes.localPurchaseOrder;
  const year = salesYearCode();
  const highest = await highestIssuedLocalPurchaseOrderSerial(prisma, companyId, prefix, year);
  let serial = nextSerialFromHighest(highest, settings.localPurchaseOrder);
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const candidate = formatDocumentNumber(prefix, year, serial);
    const taken = await prisma.localPurchaseOrder.findFirst({
      where: { companyId, lpoNumber: { equals: candidate, mode: 'insensitive' } },
      select: { id: true },
    });
    if (!taken) return candidate;
    serial += 1;
  }
  throw new LpoError('Could not assign the next LPO number', 409);
}

/**
 * Receipt lines linked to an LPO. A receipt saved with the LPO id is matched by id.
 * An older receipt that only kept the LPO number as text is matched by that number,
 * so a delivery recorded before the LPO picker still counts toward the LPO status.
 */
async function loadSlices(companyId: string, lpoId?: string): Promise<BatchSliceRow[]> {
  const linkedId = Prisma.sql`NULLIF(TRIM(batch.meta->'receiptHeader'->>'localPurchaseOrderId'), '')`;
  const resolvedId = Prisma.sql`COALESCE(${linkedId}, lpo.id)`;
  return prisma.$queryRaw<BatchSliceRow[]>`
    SELECT
      ${resolvedId} AS "lpoId",
      batch."materialId",
      batch."quantityReceived",
      batch.notes,
      batch."receiptNumber",
      batch.meta
    FROM "StockBatch" batch
    LEFT JOIN "LocalPurchaseOrder" lpo
      ON lpo."companyId" = batch."companyId"
      AND ${linkedId} IS NULL
      AND LOWER(lpo."lpoNumber") = LOWER(TRIM(batch.meta->'receiptHeader'->>'lpoNumber'))
    WHERE batch."companyId" = ${companyId}
      AND ${lpoId ? Prisma.sql`${resolvedId} = ${lpoId}` : Prisma.sql`${resolvedId} IS NOT NULL`}
  `;
}

export async function slicesInLpoUom(companyId: string, lpoId?: string) {
  const rows = await loadSlices(companyId, lpoId);
  const materialIds = [...new Set(rows.map((row) => row.materialId))];
  const uoms = materialIds.length
    ? await prisma.materialUom.findMany({ where: { companyId, materialId: { in: materialIds } } })
    : [];
  const uomsByMaterial = new Map<string, typeof uoms>();
  for (const uom of uoms) {
    const list = uomsByMaterial.get(uom.materialId) ?? [];
    list.push(uom);
    uomsByMaterial.set(uom.materialId, list);
  }

  const orderUomByLine = new Map<string, Map<string, string | null>>();
  if (lpoId) {
    const lines = await prisma.localPurchaseOrderLine.findMany({
      where: { companyId, localPurchaseOrderId: lpoId },
      select: { materialId: true, quantityUomId: true },
    });
    const map = new Map(lines.map((line) => [line.materialId, line.quantityUomId]));
    orderUomByLine.set(lpoId, map);
  } else {
    const lines = await prisma.localPurchaseOrderLine.findMany({
      where: { companyId },
      select: { localPurchaseOrderId: true, materialId: true, quantityUomId: true },
    });
    for (const line of lines) {
      const map = orderUomByLine.get(line.localPurchaseOrderId) ?? new Map<string, string | null>();
      map.set(line.materialId, line.quantityUomId);
      orderUomByLine.set(line.localPurchaseOrderId, map);
    }
  }

  const received = new Map<string, LpoReceivedSlice[]>();
  const billed = new Map<string, LpoReceivedSlice[]>();
  for (const row of rows) {
    const uomId = orderUomByLine.get(row.lpoId)?.get(row.materialId) ?? null;
    const materialUoms = uomsByMaterial.get(row.materialId) ?? [];
    const uomMap = new Map(materialUoms.map((uom) => [uom.id, uom]));
    const baseQty = decimalToNumberOrZero(row.quantityReceived);
    let quantity = baseQty;
    let lpoFactor = 1;
    if (uomId && uomMap.has(uomId)) {
      lpoFactor = computeFactorToBase(uomId, uomMap);
      if (lpoFactor > 0) quantity = baseQty / lpoFactor;
    }
    const lineMeta = parseReceiptLineMetadata(row.meta);
    let billedQty = quantity;
    if (lineMeta.billQuantity != null) {
      const displayFactor = lineMeta.quantityUomId && uomMap.has(lineMeta.quantityUomId)
        ? computeFactorToBase(lineMeta.quantityUomId, uomMap)
        : 1;
      const billBase = lineMeta.billQuantity * (displayFactor > 0 ? displayFactor : 1);
      billedQty = lpoFactor > 0 ? billBase / lpoFactor : billBase;
    }
    const cancelled = parseReceiptCancellationMetadata(row.notes).isCancelled;
    const receiptNumber = row.receiptNumber ?? '';
    const receivedSlices = received.get(row.lpoId) ?? [];
    receivedSlices.push({ materialId: row.materialId, quantity, receiptNumber, cancelled });
    received.set(row.lpoId, receivedSlices);
    const billedSlices = billed.get(row.lpoId) ?? [];
    billedSlices.push({ materialId: row.materialId, quantity: billedQty, receiptNumber, cancelled });
    billed.set(row.lpoId, billedSlices);
  }
  return { received, billed };
}

/** Company details for the LPO sheet, with the letterhead and TRN saved in company settings. */
export function lpoCompany(company: {
  id: string;
  name: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  letterheadUrl: string | null;
  operationalSettings: unknown;
}) {
  return {
    name: company.name,
    address: company.address,
    phone: company.phone,
    email: company.email,
    letterheadUrl: sheetLetterheadUrl(company),
    trn: readQuotationCompanyInfo(company.operationalSettings)?.trn ?? null,
  };
}

const detailInclude = {
  supplier: {
    select: { id: true, name: true, address: true, city: true, country: true, contactPerson: true, phone: true, email: true, trnNumber: true },
  },
  company: { select: { id: true, name: true, address: true, phone: true, email: true, letterheadUrl: true, operationalSettings: true } },
  lines: {
    orderBy: { lineNo: 'asc' as const },
    include: {
      material: { select: { id: true, name: true, unit: true } },
      quantityUom: { select: { unit: { select: { name: true } } } },
      warehouse: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.LocalPurchaseOrderInclude;

type DetailRecord = Prisma.LocalPurchaseOrderGetPayload<{ include: typeof detailInclude }>;

function billedQtyFor(slices: LpoReceivedSlice[] | undefined, materialId: string, excludeReceiptNumber?: string | null) {
  const skip = excludeReceiptNumber?.trim() || '';
  return (slices ?? []).reduce((sum, slice) => {
    if (slice.cancelled || slice.materialId !== materialId) return sum;
    if (skip && slice.receiptNumber === skip) return sum;
    return sum + slice.quantity;
  }, 0);
}

/**
 * The subtotal of a sheet in another currency, as the supplier bill has it: the total is converted, and VAT comes off it.
 * When the company's VAT percent changed after the LPO was saved, the subtotal is converted by itself.
 */
function foreignSubtotalFils(document: LpoDocument, rate: number, savedVatFils: number, vatHundredths: number): number {
  const totals = lpoTotals(document, vatHundredths);
  const decimals = documentDecimals(document);
  return toBaseFils(totals.vatFils, decimals, rate) === savedVatFils
    ? toBaseFils(totals.totalFils, decimals, rate) - savedVatFils
    : toBaseFils(totals.subtotalFils, decimals, rate);
}

/** A draft has no lines of its own, so they are read from its sheet. A row without a quantity or rate shows zero. */
function presentDraft(record: DetailRecord, vatHundredths: number) {
  const document = readLpoDocument(record.document);
  const rate = document && isForeign(document.currency) ? documentRate(document) : null;
  const lines = draftLines(document).map((row, index) => {
    const sheetCost = row.unitPrice ?? 0;
    const quantity = row.quantity ?? 0;
    return {
      id: row.rowId,
      lineNo: index + 1,
      materialId: row.materialId,
      materialName: row.materialName,
      unit: row.unit,
      quantity,
      quantityUomId: row.quantityUomId || null,
      unitCost: rate ? sheetCost / rate : sheetCost,
      warehouseId: row.warehouseId,
      warehouseName: '',
      orderedQty: quantity,
      receivedQty: 0,
      billedQty: 0,
      openQty: quantity,
    };
  });
  const subtotal = lines.reduce((sum, line) => sum + line.quantity * line.unitCost, 0);
  const tax = record.includeTax ? vatFils(epsilonToFils(subtotal), vatHundredths) / 100 : 0;
  return {
    id: record.id,
    lpoNumber: '',
    isDraft: true,
    supplierId: record.supplierId,
    supplierName: record.supplier.name,
    orderDate: record.orderDate.toISOString(),
    expectedDate: record.expectedDate?.toISOString() ?? null,
    notes: record.notes,
    supplier: record.supplier,
    document,
    includeTax: record.includeTax,
    taxAmount: record.includeTax ? tax : null,
    subtotal,
    total: subtotal + tax,
    lineCount: lines.length,
    filled: false,
    status: 'draft' as const,
    partReceived: false,
    editable: true,
    hasReceipt: false,
    company: lpoCompany(record.company),
    lines,
  };
}

function present(
  record: DetailRecord,
  slices: LpoReceivedSlice[],
  billedSlices: LpoReceivedSlice[],
  vatHundredths: number,
  excludeReceiptNumber?: string | null,
) {
  if (record.isDraft) return presentDraft(record, vatHundredths);
  const summary = summarizeLpoLines(
    record.lines.map((line) => ({
      materialId: line.materialId,
      orderedQty: decimalToNumberOrZero(line.quantity),
    })),
    slices,
    excludeReceiptNumber,
  );
  const balanceByMaterial = new Map(summary.lines.map((line) => [line.materialId, line]));
  const document = readLpoDocument(record.document);
  const rate = document && isForeign(document.currency) ? documentRate(document) : null;
  /** What each material costs on the sheet, when the sheet is in another currency. */
  const sheetCost = new Map(document && rate != null ? linesFromLpoDocument(document).map((line) => [line.materialId, line.unitCost]) : []);
  const subtotal = document && rate != null
    ? foreignSubtotalFils(document, rate, record.includeTax ? epsilonToFils(decimalToNumberOrZero(record.taxAmount)) : 0, vatHundredths) / 100
    : record.lines.reduce(
      (sum, line) => sum + decimalToNumberOrZero(line.quantity) * decimalToNumberOrZero(line.unitCost),
      0,
    );
  const tax = record.includeTax ? decimalToNumberOrZero(record.taxAmount) : 0;
  /** Line totals that add up to the converted subtotal. */
  const lineTotals = rate != null
    ? splitFils(epsilonToFils(subtotal), record.lines.map((line) => ({
      materialId: line.materialId,
      amount: (decimalToNumberOrZero(line.quantity) * (sheetCost.get(line.materialId) ?? 0)) / rate,
    })))
    : [];
  const receivedAgainstOrder = (slices ?? []).some((slice) => !slice.cancelled);
  return {
    id: record.id,
    lpoNumber: record.lpoNumber ?? '',
    isDraft: false,
    supplierId: record.supplierId,
    supplierName: record.supplier.name,
    orderDate: record.orderDate.toISOString(),
    expectedDate: record.expectedDate?.toISOString() ?? null,
    notes: record.notes,
    supplier: record.supplier,
    document,
    includeTax: record.includeTax,
    taxAmount: record.taxAmount == null ? null : decimalToNumberOrZero(record.taxAmount),
    subtotal,
    total: subtotal + tax,
    lineCount: record.lines.length,
    filled: summary.filled,
    status: summary.filled ? 'processed' as const : 'unprocessed' as const,
    partReceived: !summary.filled && summary.lines.some((line) => line.receivedQty > 0),
    editable: !summary.filled,
    hasReceipt: receivedAgainstOrder,
    company: lpoCompany(record.company),
    lines: record.lines.map((line) => {
      const balance = balanceByMaterial.get(line.materialId);
      return {
        id: line.id,
        lineNo: line.lineNo,
        materialId: line.materialId,
        materialName: line.material.name,
        unit: line.quantityUom?.unit.name || line.material.unit,
        quantity: decimalToNumberOrZero(line.quantity),
        quantityUomId: line.quantityUomId,
        unitCost: decimalToNumberOrZero(line.unitCost),
        ...(sheetCost.has(line.materialId) ? { currencyUnitCost: sheetCost.get(line.materialId) } : {}),
        ...(rate != null ? { lineTotal: (lineTotals.find((row) => row.materialId === line.materialId)?.fils ?? 0) / 100 } : {}),
        warehouseId: line.warehouseId,
        warehouseName: line.warehouse.name,
        orderedQty: balance?.orderedQty ?? decimalToNumberOrZero(line.quantity),
        receivedQty: balance?.receivedQty ?? 0,
        billedQty: billedQtyFor(billedSlices, line.materialId, excludeReceiptNumber),
        openQty: balance?.openQty ?? decimalToNumberOrZero(line.quantity),
      };
    }),
  };
}

async function loadDetail(companyId: string, id: string, excludeReceiptNumber?: string | null) {
  const record = await prisma.localPurchaseOrder.findFirst({
    where: { id, companyId },
    include: detailInclude,
  });
  if (!record) throw new LpoError('Local purchase order not found', 404);
  const grouped = await slicesInLpoUom(companyId, id);
  return present(record, grouped.received.get(id) ?? [], grouped.billed.get(id) ?? [], await readVatHundredths(prisma, companyId), excludeReceiptNumber);
}

export async function listOpenLocalPurchaseOrders(
  companyId: string,
  search?: string,
  status: LpoStatusFilter = 'unprocessed',
) {
  const query = cleanText(search);
  const records = await prisma.localPurchaseOrder.findMany({
    where: {
      companyId,
      ...(status === 'all' ? {} : { isDraft: status === 'draft' }),
      ...(query
        ? {
            OR: [
              { lpoNumber: { contains: query, mode: 'insensitive' } },
              { supplier: { name: { contains: query, mode: 'insensitive' } } },
            ],
          }
        : {}),
    },
    include: detailInclude,
    orderBy: [{ orderDate: 'desc' }, { lpoNumber: 'desc' }],
  });
  const grouped = await slicesInLpoUom(companyId);
  const vatHundredths = await readVatHundredths(prisma, companyId);
  return records
    .map((record) => present(record, grouped.received.get(record.id) ?? [], grouped.billed.get(record.id) ?? [], vatHundredths))
    .filter((row) => status === 'all' || row.status === status);
}

export type LpoReceiveState = 'processed' | 'part_received' | 'unprocessed';

/**
 * Receive state of each LPO raised to one supplier, keyed by LPO id.
 * Uses the same balance rules as the LPO list, so both screens agree.
 */
export async function lpoReceiveStatesForSupplier(companyId: string, supplierId: string) {
  const records = await prisma.localPurchaseOrder.findMany({
    where: { companyId, supplierId, isDraft: false },
    select: { id: true, lines: { select: { materialId: true, quantity: true } } },
  });
  const states = new Map<string, LpoReceiveState>();
  if (records.length === 0) return states;
  const grouped = await slicesInLpoUom(companyId);
  for (const record of records) {
    const summary = summarizeLpoLines(
      record.lines.map((line) => ({ materialId: line.materialId, orderedQty: decimalToNumberOrZero(line.quantity) })),
      grouped.received.get(record.id) ?? [],
    );
    const anyReceived = summary.lines.some((line) => line.receivedQty > 0);
    states.set(record.id, summary.filled ? 'processed' : anyReceived ? 'part_received' : 'unprocessed');
  }
  return states;
}

export async function getLocalPurchaseOrder(companyId: string, id: string, excludeReceiptNumber?: string | null) {
  return loadDetail(companyId, id, excludeReceiptNumber);
}

async function writeLines(db: Db, companyId: string, localPurchaseOrderId: string, lines: ReturnType<typeof validateLines>) {
  await db.localPurchaseOrderLine.createMany({
    data: lines.map((line) => ({
      companyId,
      localPurchaseOrderId,
      lineNo: line.lineNo,
      materialId: line.materialId,
      quantity: line.quantity,
      quantityUomId: line.quantityUomId,
      unitCost: line.unitCost,
      warehouseId: line.warehouseId,
    })),
  });
}

async function storedTaxAmount(companyId: string, includeTax: boolean, lines: LpoLineInput[]): Promise<number | null> {
  if (!includeTax) return null;
  const subtotalFils = epsilonToFils(lines.reduce((sum, line) => sum + line.quantity * line.unitCost, 0));
  const hundredths = await readVatHundredths(prisma, companyId);
  return Number(hundredthsToDecimalString(vatFils(subtotalFils, hundredths)));
}

export async function createLocalPurchaseOrder(companyId: string, rawInput: LpoWriteInput) {
  const { input, document, taxAmount: sheetTax } = await fromSheet(companyId, rawInput);
  const lines = validateLines(input.lines);
  const supplier = await prisma.supplier.findFirst({
    where: { id: input.supplierId, companyId },
    select: { id: true },
  });
  if (!supplier) throw new LpoError('Supplier is required');
  const lpoNumber = cleanText(input.lpoNumber) ?? (await assignNextLpoNumber(companyId));
  await assertNumberFree(companyId, lpoNumber);
  // Read before the transaction: the live server has one database connection, and the transaction holds it.
  const taxAmount = sheetTax !== undefined ? sheetTax : await storedTaxAmount(companyId, Boolean(input.includeTax), lines);
  const created = await prisma.$transaction(async (tx) => {
    const header = await tx.localPurchaseOrder.create({
      data: {
        companyId,
        lpoNumber,
        supplierId: supplier.id,
        orderDate: parseDay(input.orderDate, 'Order date'),
        expectedDate: cleanText(input.expectedDate) ? parseDay(input.expectedDate as string, 'Expected date') : null,
        notes: cleanText(input.notes),
        includeTax: Boolean(input.includeTax),
        taxAmount,
        ...(document ? { document: document as unknown as Prisma.InputJsonValue } : {}),
      },
    });
    await writeLines(tx, companyId, header.id, lines);
    return header;
  });
  return loadDetail(companyId, created.id);
}

const DRAFT_GONE = 'This draft was already submitted or deleted. Open the LPO list again.';

async function requireSupplier(companyId: string, supplierId: string) {
  const supplier = await prisma.supplier.findFirst({ where: { id: supplierId, companyId }, select: { id: true } });
  if (!supplier) throw new LpoError('Supplier is required');
  return supplier;
}

/** Keeps the sheet of a draft as it is. What is missing on it is checked when it is submitted. */
async function saveDraft(companyId: string, id: string, input: LpoWriteInput) {
  const document = readLpoDocument(input.document);
  if (!document) throw new LpoError('The LPO sheet could not be read');
  const supplier = await requireSupplier(companyId, input.supplierId);
  const saved = await prisma.localPurchaseOrder.updateMany({
    where: { id, companyId, isDraft: true },
    data: {
      supplierId: supplier.id,
      ...(document.date ? { orderDate: parseDay(document.date, 'Order date') } : {}),
      expectedDate: document.expectedDate ? parseDay(document.expectedDate, 'Expected date') : null,
      includeTax: document.includeVat,
      document: document as unknown as Prisma.InputJsonValue,
    },
  });
  if (saved.count === 0) throw new LpoError(DRAFT_GONE, 409);
}

/** The draft passes every check of a new LPO, gets its number and lines, and can be received from then on. */
async function submitDraft(companyId: string, id: string, rawInput: LpoWriteInput) {
  const { input, document, taxAmount: sheetTax } = await fromSheet(companyId, rawInput);
  if (!document) throw new LpoError('The LPO sheet could not be read');
  const lines = validateLines(input.lines);
  const supplier = await requireSupplier(companyId, input.supplierId);
  // A draft does not hold its materials, so one could have been deleted since.
  const known = new Set((await prisma.material.findMany({
    where: { companyId, id: { in: lines.map((line) => line.materialId) } },
    select: { id: true },
  })).map((material) => material.id));
  const lost = document.rows.find((row) => row.materialId && !known.has(row.materialId));
  if (lost) throw new LpoError(`${lost.materialName || 'A material'} no longer exists. Remove it from the sheet.`);
  const lpoNumber = cleanText(input.lpoNumber) ?? (await assignNextLpoNumber(companyId));
  await assertNumberFree(companyId, lpoNumber, id);
  // Read before the transaction: the live server has one database connection, and the transaction holds it.
  const taxAmount = sheetTax !== undefined ? sheetTax : await storedTaxAmount(companyId, Boolean(input.includeTax), lines);
  await prisma.$transaction(async (tx) => {
    const submitted = await tx.localPurchaseOrder.updateMany({
      where: { id, companyId, isDraft: true },
      data: {
        isDraft: false,
        lpoNumber,
        supplierId: supplier.id,
        orderDate: parseDay(input.orderDate, 'Order date'),
        expectedDate: cleanText(input.expectedDate) ? parseDay(input.expectedDate as string, 'Expected date') : null,
        includeTax: Boolean(input.includeTax),
        taxAmount,
        document: document as unknown as Prisma.InputJsonValue,
      },
    });
    if (submitted.count === 0) throw new LpoError(DRAFT_GONE, 409);
    await writeLines(tx, companyId, id, lines);
  });
}

export async function updateLocalPurchaseOrder(companyId: string, id: string, rawInput: LpoWriteInput) {
  const current = await loadDetail(companyId, id);
  if (!current.editable) {
    throw new LpoError('This LPO has already been received and can no longer be edited', 409);
  }
  if (current.isDraft) {
    await (rawInput.submit ? submitDraft(companyId, id, rawInput) : saveDraft(companyId, id, rawInput));
    return loadDetail(companyId, id);
  }
  const { input, document, taxAmount: sheetTax } = await fromSheet(companyId, rawInput);
  const lines = validateLines(input.lines);
  const supplier = await prisma.supplier.findFirst({
    where: { id: input.supplierId, companyId },
    select: { id: true },
  });
  if (!supplier) throw new LpoError('Supplier is required');
  const lpoNumber = cleanText(input.lpoNumber);
  if (!lpoNumber) throw new LpoError('LPO number is required');
  if (current.hasReceipt) {
    if (supplier.id !== current.supplierId) throw new LpoError('Goods are already received against this LPO, so its supplier cannot change', 409);
    if (lpoNumber !== current.lpoNumber) throw new LpoError('Goods are already received against this LPO, so its number cannot change', 409);
    const usedByMaterial = new Map(current.lines.map((line) => [line.materialId, Math.max(line.receivedQty, line.billedQty)]));
    const problem = lpoChangeProblem(current.lines, lines, (materialId) => usedByMaterial.get(materialId) ?? 0);
    if (problem) throw new LpoError(problem, 409);
  }
  await assertNumberFree(companyId, lpoNumber, id);
  // Read before the transaction: the live server has one database connection, and the transaction holds it.
  const taxAmount = sheetTax !== undefined ? sheetTax : await storedTaxAmount(companyId, Boolean(input.includeTax), lines);
  await prisma.$transaction(async (tx) => {
    await tx.localPurchaseOrder.update({
      where: { id },
      data: {
        lpoNumber,
        supplierId: supplier.id,
        orderDate: parseDay(input.orderDate, 'Order date'),
        expectedDate: cleanText(input.expectedDate) ? parseDay(input.expectedDate as string, 'Expected date') : null,
        // The sheet keeps its own notes in sections; the old notes field stays as it was.
        ...(document ? { document: document as unknown as Prisma.InputJsonValue } : { notes: cleanText(input.notes) }),
        includeTax: Boolean(input.includeTax),
        taxAmount,
      },
    });
    await tx.localPurchaseOrderLine.deleteMany({ where: { localPurchaseOrderId: id, companyId } });
    await writeLines(tx, companyId, id, lines);
  });
  return loadDetail(companyId, id);
}

export async function deleteLocalPurchaseOrder(companyId: string, id: string) {
  const current = await prisma.localPurchaseOrder.findFirst({ where: { id, companyId }, select: { id: true } });
  if (!current) throw new LpoError('Local purchase order not found', 404);
  const grouped = await slicesInLpoUom(companyId, id);
  if ((grouped.received.get(id) ?? []).some((slice) => !slice.cancelled)) {
    throw new LpoError('This LPO cannot be deleted while a goods receipt still uses it', 409);
  }
  await prisma.localPurchaseOrder.delete({ where: { id } });
  return { deleted: true };
}
