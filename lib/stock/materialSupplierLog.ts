import { isWarehouseTransferReceiptNumber } from '@/lib/stock/warehouseTransferConstants';
import { parseReceiptCancellationMetadata } from '@/lib/utils/receiptCancellation';

const INTERCOMPANY_RECEIPT_NUMBER = /^XFER-[A-Z0-9]{8}$/;
const SUPPLY_RECEIPT_LIMIT = 5;

export type SupplierLogBatchInput = {
  id: string;
  receiptNumber: string | null;
  warehouseId: string | null;
  warehouseName: string | null;
  unitCost: number;
  quantityReceived?: number | null;
  displayQuantity?: number | null;
  displayUnitCost?: number | null;
  displayUnit?: string | null;
  supplier: string | null;
  supplierId: string | null;
  supplierRefName: string | null;
  receivedDate: Date | string;
  createdAt: Date | string;
  notes: string | null;
};

export type SupplierLogSupply = {
  receiptNumber: string;
  warehouseName: string | null;
  receivedDate: string;
  quantity: number;
  price: number;
  totalCost: number;
  unit: string | null;
};

export type SupplierLogSupplier = {
  supplierId: string | null;
  supplierName: string;
  lastSuppliedAt: string;
  lastPrice: number;
  lastQuantity: number;
  lastUnit: string | null;
  supplies: SupplierLogSupply[];
};

type SupplyLine = {
  id: string;
  receiptNumber: string;
  warehouseId: string | null;
  warehouseName: string | null;
  quantity: number;
  price: number;
  totalCost: number;
  unit: string | null;
  supplier: string | null;
  supplierId: string | null;
  supplierRefName: string | null;
  receivedDate: Date;
  createdAt: Date;
};

type SupplierGroup = {
  supplierId: string | null;
  lines: SupplyLine[];
  names: Set<string>;
};

function normalizeName(value: string | null | undefined) {
  return (value ?? '').trim().toLowerCase();
}

function asDate(value: Date | string) {
  return value instanceof Date ? value : new Date(value);
}

function compareLines(left: SupplyLine, right: SupplyLine) {
  const receivedDelta = right.receivedDate.getTime() - left.receivedDate.getTime();
  if (receivedDelta !== 0) return receivedDelta;
  const createdDelta = right.createdAt.getTime() - left.createdAt.getTime();
  if (createdDelta !== 0) return createdDelta;
  return right.id.localeCompare(left.id);
}

function blankToNull(value: string | null | undefined) {
  const trimmed = value?.trim() ?? '';
  return trimmed ? trimmed : null;
}

function finiteNumber(value: number | null | undefined): value is number {
  return value != null && Number.isFinite(value);
}

function lineQuantity(batch: SupplierLogBatchInput) {
  if (finiteNumber(batch.displayQuantity)) return batch.displayQuantity;
  if (finiteNumber(batch.quantityReceived)) return batch.quantityReceived;
  return 0;
}

function lineTotal(batch: SupplierLogBatchInput) {
  if (finiteNumber(batch.displayQuantity) && finiteNumber(batch.displayUnitCost)) {
    return batch.displayQuantity * batch.displayUnitCost;
  }
  const quantity = finiteNumber(batch.quantityReceived) ? batch.quantityReceived : 0;
  return quantity * batch.unitCost;
}

function toLine(batch: SupplierLogBatchInput): SupplyLine | null {
  const receiptNumber = blankToNull(batch.receiptNumber);
  if (!receiptNumber) return null;
  if (isWarehouseTransferReceiptNumber(receiptNumber)) return null;
  if (INTERCOMPANY_RECEIPT_NUMBER.test(receiptNumber)) return null;
  if (parseReceiptCancellationMetadata(batch.notes).isCancelled) return null;

  const supplierId = blankToNull(batch.supplierId);
  const supplier = blankToNull(batch.supplier);
  if (!supplierId && !supplier) return null;
  if (!supplierId && normalizeName(supplier) === 'opening balance') return null;

  return {
    id: batch.id,
    receiptNumber,
    warehouseId: blankToNull(batch.warehouseId),
    warehouseName: blankToNull(batch.warehouseName),
    quantity: lineQuantity(batch),
    price:
      batch.displayUnitCost != null && Number.isFinite(batch.displayUnitCost)
        ? batch.displayUnitCost
        : batch.unitCost,
    totalCost: lineTotal(batch),
    unit: blankToNull(batch.displayUnit),
    supplier,
    supplierId,
    supplierRefName: blankToNull(batch.supplierRefName),
    receivedDate: asDate(batch.receivedDate),
    createdAt: asDate(batch.createdAt),
  };
}

function collapseLines(lines: SupplyLine[]) {
  const seen = new Set<string>();
  const collapsed: SupplyLine[] = [];
  for (const line of lines) {
    const key = `${line.receiptNumber}\0${line.warehouseId ?? ''}\0${line.price.toFixed(4)}\0${line.quantity.toFixed(3)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    collapsed.push(line);
  }
  return collapsed;
}

function rememberNames(group: SupplierGroup, line: SupplyLine) {
  const refName = normalizeName(line.supplierRefName);
  const batchName = normalizeName(line.supplier);
  if (refName) group.names.add(refName);
  if (batchName) group.names.add(batchName);
}

function displayName(group: SupplierGroup) {
  if (group.supplierId) {
    for (const line of group.lines) {
      if (line.supplierRefName) return line.supplierRefName;
    }
  }
  for (const line of group.lines) {
    if (line.supplier) return line.supplier;
  }
  return 'Supplier';
}

function latestReceiptSupplies(lines: SupplyLine[], receiptLimit: number): SupplierLogSupply[] {
  const receiptNumbers = new Set<string>();
  for (const line of lines) {
    if (receiptNumbers.has(line.receiptNumber)) continue;
    if (receiptNumbers.size === receiptLimit) break;
    receiptNumbers.add(line.receiptNumber);
  }
  return lines
    .filter((line) => receiptNumbers.has(line.receiptNumber))
    .map((line) => ({
      receiptNumber: line.receiptNumber,
      warehouseName: line.warehouseName,
      receivedDate: line.receivedDate.toISOString(),
      quantity: line.quantity,
      price: line.price,
      totalCost: line.totalCost,
      unit: line.unit,
    }));
}

export function buildMaterialSupplierLog(
  batches: SupplierLogBatchInput[],
  excludedReceiptNumbers: ReadonlySet<string> = new Set(),
  /** Receipts kept per supplier. Infinity keeps the whole history. */
  receiptLimit: number = SUPPLY_RECEIPT_LIMIT
): SupplierLogSupplier[] {
  const lines = batches
    .map(toLine)
    .filter((line): line is SupplyLine => line !== null)
    .filter((line) => !excludedReceiptNumbers.has(line.receiptNumber))
    .sort(compareLines);

  const collapsed = collapseLines(lines);
  const groups = new Map<string, SupplierGroup>();

  for (const line of collapsed) {
    const key = line.supplierId ? `id:${line.supplierId}` : `name:${normalizeName(line.supplier)}`;
    const existing = groups.get(key);
    if (existing) {
      existing.lines.push(line);
      rememberNames(existing, line);
      continue;
    }
    const group: SupplierGroup = {
      supplierId: line.supplierId,
      lines: [line],
      names: new Set(),
    };
    rememberNames(group, line);
    groups.set(key, group);
  }

  const idGroups = [...groups.values()].filter((group) => group.supplierId);
  const consumed = new Set<SupplierGroup>();

  for (const nameGroup of groups.values()) {
    if (nameGroup.supplierId) continue;
    const nameKey = normalizeName(nameGroup.lines[0]?.supplier);
    if (!nameKey) continue;
    const matches = idGroups.filter((group) => group.names.has(nameKey));
    if (matches.length === 0) continue;
    const target = matches.reduce((best, current) =>
      compareLines(current.lines[0], best.lines[0]) < 0 ? current : best
    );
    target.lines.push(...nameGroup.lines);
    for (const line of nameGroup.lines) rememberNames(target, line);
    consumed.add(nameGroup);
  }

  const suppliers = [...groups.values()]
    .filter((group) => !consumed.has(group))
    .map((group) => {
      group.lines.sort(compareLines);
      const latest = group.lines[0];
      return {
        supplierId: group.supplierId,
        supplierName: displayName(group),
        lastSuppliedAt: latest.receivedDate.toISOString(),
        lastPrice: latest.price,
        lastQuantity: latest.quantity,
        lastUnit: latest.unit,
        supplies: latestReceiptSupplies(group.lines, receiptLimit),
        sortLine: latest,
      };
    })
    .sort((left, right) => compareLines(left.sortLine, right.sortLine))
    .map(({ sortLine: _sortLine, ...supplier }) => supplier);

  return suppliers;
}

export type MaterialSupply = SupplierLogSupply & { supplierId: string | null; supplierName: string };

/** Every supply of a material in one list, whoever supplied it, latest first. */
export function listMaterialSupplies(suppliers: SupplierLogSupplier[]): MaterialSupply[] {
  return suppliers
    .flatMap((supplier) =>
      supplier.supplies.map((supply) => ({
        ...supply,
        supplierId: supplier.supplierId,
        supplierName: supplier.supplierName,
      }))
    )
    .sort((left, right) => right.receivedDate.localeCompare(left.receivedDate));
}
