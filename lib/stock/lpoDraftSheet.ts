import { readNumber } from '@/lib/sales/proformaDocument';
import { emptyLpoRow, linkLpoMaterial, type LpoDocument } from '@/lib/stock/lpoDocument';

export type LpoDraftItem = {
  materialId: string;
  name: string;
  /** Empty is the base unit. */
  quantityUomId: string;
  unit: string;
  /** Null leaves it for the user to fill in on the sheet. */
  quantity: number | null;
  /** In the company's default currency, per `unit`. */
  unitPrice: number | null;
  warehouseId: string | null;
};

/** The material rows of a draft's sheet, finished or not. */
export function draftLines(document: LpoDocument | null) {
  return (document?.rows ?? []).filter((row) => row.materialId).map((row) => ({
    rowId: row.id,
    materialId: row.materialId,
    materialName: row.materialName,
    unit: row.unit,
    quantityUomId: row.quantityUomId,
    warehouseId: document?.warehouseId || row.warehouseId,
    quantity: readNumber(row.quantity),
    unitPrice: readNumber(row.unitPrice),
  }));
}

function isBlankRow(row: LpoDocument['rows'][number]) {
  return !row.materialId && !row.description.trim() && !row.quantity.trim() && !row.unitPrice.trim();
}

/** Links a row to the item and fills in its price, in the currency of the sheet. */
function withItem(document: LpoDocument, rowId: string, item: LpoDraftItem): LpoDocument {
  const priced = item.unitPrice === 0
    ? { ...document, rows: document.rows.map((row) => (row.id === rowId ? { ...row, unitPrice: '0' } : row)) }
    : document;
  const linked = linkLpoMaterial(priced, rowId, {
    id: item.materialId,
    name: item.name,
    unit: item.unit,
    quantityUomId: item.quantityUomId,
    unitPrice: item.unitPrice ? String(item.unitPrice) : '',
  });
  return { ...linked, warehouseId: document.warehouseId };
}

/**
 * Puts items on a draft's sheet. A material that is already on it gets the quantity added to its row,
 * because an LPO has one row for each material; that needs the same unit. Its price is filled in only when it was empty.
 */
export function addItemsToSheet(document: LpoDocument, items: LpoDraftItem[]): { document: LpoDocument } | { problem: string } {
  let next: LpoDocument = { ...document, rows: document.rows.filter((row) => !isBlankRow(row)) };
  for (const item of items) {
    const existing = next.rows.find((row) => row.materialId === item.materialId);
    if (existing) {
      if (existing.quantityUomId !== item.quantityUomId && existing.unit !== item.unit) {
        return { problem: `${item.name} is already on this draft in ${existing.unit}. Choose ${existing.unit} here, or change it on the draft.` };
      }
      const total = (readNumber(existing.quantity) ?? 0) + (item.quantity ?? 0);
      const quantity = total > 0 ? String(Number(total.toFixed(3))) : '';
      next = { ...next, rows: next.rows.map((row) => (row.id === existing.id ? { ...row, quantity } : row)) };
      if (!existing.unitPrice.trim() && item.unitPrice != null) next = withItem(next, existing.id, item);
      continue;
    }
    const row = { ...emptyLpoRow(), quantity: item.quantity ? String(item.quantity) : '' };
    next = withItem({ ...next, rows: [...next.rows, row] }, row.id, item);
  }
  // One warehouse for the whole LPO: filled in when the items agree on it, else the user chooses.
  const usual = new Set(items.map((item) => item.warehouseId).filter(Boolean));
  if (!next.warehouseId && usual.size === 1) next = { ...next, warehouseId: [...usual][0] as string };
  return { document: next };
}
