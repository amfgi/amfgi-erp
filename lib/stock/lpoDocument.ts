/**
 * The LPO A4 sheet, kept as JSON on LocalPurchaseOrder.document (same idea as SalesInvoice.document).
 * Each item row stays linked to a material, because goods receipts and the Processed status
 * match LPO lines by material. Every item goes to the one LPO warehouse (the Ship To place).
 * The server rebuilds LocalPurchaseOrderLine rows from the sheet, so receiving and billing
 * keep working as before.
 */
import { FALLBACK_CURRENCY, findCurrency } from '@/lib/money/currencies';
import { cleanDocumentCurrency, documentCode, documentDecimals, isForeign, priceInDocument, type DocumentCurrency } from '@/lib/money/documentCurrency';
import { vatFils } from '@/lib/accounting/vatRate';
import { DEFAULT_TRN, looseHtml, plainText, sanitizeRichText, type RichText } from '@/lib/sales/quotationDocument';
import { filsInWords, filsText, readNumber, richLines } from '@/lib/sales/proformaDocument';

export { filsText, richLines };

export type LpoColumnKind = 'sl' | 'description' | 'unit' | 'quantity' | 'unitPrice' | 'vatPercent' | 'vatAmount' | 'total' | 'custom';

export type LpoColumn = { id: string; kind: LpoColumnKind; name: string };

export type LpoRow = {
  id: string;
  description: RichText;
  /** Linked material. Empty on a text-only row (a heading or a note). */
  materialId: string;
  /** Material name when it was picked, for the link chip. Not printed. */
  materialName: string;
  quantityUomId: string;
  /** Only used when the LPO has no warehouse of its own. The LPO warehouse wins. */
  warehouseId: string;
  unit: string;
  quantity: string;
  unitPrice: string;
  extras: Record<string, RichText>;
  /** The default currency price the rate was filled from, so it can follow the sheet's currency and rate. */
  pricedFrom?: number;
  /** Row background, such as #dbeafe. Empty for none. */
  shade?: string;
};

export type LpoInfoRow = { id: string; label: RichText; value: RichText };

export type LpoSupplier = {
  name: RichText;
  address: RichText;
  contact: RichText;
  trn: RichText;
};

export type LpoSection = { id: string; type: 'blank'; name: RichText; body: RichText };

export type LpoDocument = {
  kind: 'lpo';
  version: 1;
  title: RichText;
  date: string;
  expectedDate: string;
  /** Extra label + value rows in the top box, such as Quote Ref or Job No. */
  infoRows: LpoInfoRow[];
  supplier: LpoSupplier;
  shipTo: RichText;
  /** The warehouse every item is received into. The Ship To box says where that is. */
  warehouseId: string;
  companyTrn: string;
  /** Rows under the supplier boxes, such as Payment Terms and Delivery. */
  terms: LpoInfoRow[];
  columns: LpoColumn[];
  widths?: Record<string, number>;
  rows: LpoRow[];
  /** The currency the sheet is written in and its exchange rate. Missing means AED. */
  currency?: DocumentCurrency;
  /** Row heights in mm the user dragged, by row id; 'header' is the column titles. */
  rowHeights?: Record<string, number>;
  includeVat: boolean;
  amountWords: RichText;
  amountWordsCustomized?: boolean;
  /** Custom sections (terms and conditions, warranty, anything) printed after the totals. */
  sections: LpoSection[];
  preparedBy: RichText;
  showSign: boolean;
  showStamp: boolean;
  fileName?: string;
};

export const LPO_TITLE = 'Local Purchase Order';
export const LPO_ROW_SHADES = ['#dbeafe', '#dcfce7', '#fef9c3', '#fde2e2', '#ede9fe', '#e5e7eb'];

const FIXED_COLUMNS: Record<Exclude<LpoColumnKind, 'custom'>, string> = {
  sl: 'SL',
  description: 'Description',
  unit: 'U/M',
  quantity: 'Qty',
  unitPrice: 'Rate',
  vatPercent: 'VAT',
  vatAmount: 'VAT Amt',
  total: 'Amount',
};

/** Columns that hold the money. They can move but never leave the table. */
export const LPO_REQUIRED_COLUMNS: LpoColumnKind[] = ['description', 'quantity', 'unitPrice', 'total'];
/** Columns the user can take off and add back. */
export const LPO_OPTIONAL_COLUMNS: Array<'sl' | 'unit' | 'vatPercent' | 'vatAmount'> = ['sl', 'unit', 'vatPercent', 'vatAmount'];

const DEFAULT_WIDTH: Record<LpoColumnKind, number> = {
  sl: 6,
  description: 36,
  unit: 8,
  quantity: 8,
  unitPrice: 12,
  vatPercent: 7,
  vatAmount: 11,
  total: 14,
  custom: 12,
};

const LIMITS = { rows: 300, columns: 12, custom: 4, infoRows: 20, terms: 20, sections: 20, number: 30 };

function newId() {
  return typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `id-${Math.random().toString(36).slice(2)}`;
}

export function escapeHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Plain text with line breaks, as rich text. */
export function htmlLines(value: string) {
  return escapeHtml(value).replace(/\r?\n/g, '<br>');
}

export function lpoFixedColumn(kind: Exclude<LpoColumnKind, 'custom'>): LpoColumn {
  return { id: kind, kind, name: FIXED_COLUMNS[kind] };
}

export function lpoCustomColumn(name = 'Column'): LpoColumn {
  return { id: newId(), kind: 'custom', name };
}

export function emptyLpoRow(): LpoRow {
  return { id: newId(), description: '', materialId: '', materialName: '', quantityUomId: '', warehouseId: '', unit: '', quantity: '', unitPrice: '', extras: {} };
}

export function emptyLpoInfoRow(label = 'Label'): LpoInfoRow {
  return { id: newId(), label, value: '' };
}

export function emptyLpoSection(): LpoSection {
  return { id: newId(), type: 'blank', name: 'Terms &amp; Conditions', body: '' };
}

export type LpoCompanyInfo = { name: string; address: string | null; phone?: string | null; trn?: string | null };

export type LpoSupplierInfo = {
  name: string;
  address?: string | null;
  city?: string | null;
  country?: string | null;
  contactPerson?: string | null;
  phone?: string | null;
  email?: string | null;
  trnNumber?: string | null;
};

/** Al Muraqib's own delivery address, from the reference LPO. */
export const LPO_SHIP_TO: RichText = [
  '<b>Al Muraqib Fiber Glass Industry LLC</b>',
  'Plot#812 Al Bataeh, P.O.Box:2719, Sharjah',
  'Contact: Mr. Syeed (050-5009524)',
].join('<br>');

/**
 * Where goods are delivered on a new LPO. Al Muraqib always gets its fixed address;
 * another company gets the address on its profile. Either can be changed on the sheet.
 */
export function companyShipTo(company: LpoCompanyInfo | null | undefined): RichText {
  if (!company?.name) return '';
  if (/al\s*muraqib/i.test(company.name)) return LPO_SHIP_TO;
  const lines = [`<b>${escapeHtml(company.name)}</b>`];
  if (company.address?.trim()) lines.push(htmlLines(company.address.trim()));
  if (company.phone?.trim()) lines.push(`Tel: ${escapeHtml(company.phone.trim())}`);
  return lines.join('<br>');
}

/** The supplier box, filled from the supplier record. The user can still change it on the sheet. */
export function supplierBox(supplier: LpoSupplierInfo): LpoSupplier {
  const place = [supplier.address, supplier.city, supplier.country].map((part) => part?.trim() ?? '').filter(Boolean).join(', ');
  const contact = [supplier.contactPerson?.trim() ? `Contact: ${supplier.contactPerson.trim()}` : '', supplier.phone?.trim() ?? '']
    .filter(Boolean)
    .join(' · ');
  const contactLines = [contact, supplier.email?.trim() ?? ''].filter(Boolean).map(escapeHtml).join('<br>');
  return {
    name: `<b>${escapeHtml(supplier.name)}</b>`,
    address: htmlLines(place),
    contact: contactLines,
    trn: escapeHtml(supplier.trnNumber?.trim() ?? ''),
  };
}

export function emptyLpoDocument(input?: {
  date?: string;
  company?: LpoCompanyInfo | null;
  preparedBy?: string;
  includeVat?: boolean;
  warehouseId?: string;
}): LpoDocument {
  return {
    kind: 'lpo',
    version: 1,
    title: LPO_TITLE,
    date: input?.date ?? '',
    expectedDate: '',
    infoRows: [],
    supplier: { name: '', address: '', contact: '', trn: '' },
    shipTo: companyShipTo(input?.company),
    warehouseId: input?.warehouseId ?? '',
    companyTrn: input?.company?.trn ?? DEFAULT_TRN,
    terms: [
      { id: newId(), label: 'Payment Terms', value: 'Due on receipt' },
      { id: newId(), label: 'Delivery', value: '' },
    ],
    columns: (['sl', 'description', 'unit', 'quantity', 'unitPrice', 'vatPercent', 'vatAmount', 'total'] as const).map(lpoFixedColumn),
    rows: [emptyLpoRow()],
    includeVat: input?.includeVat ?? true,
    amountWords: '',
    sections: [],
    preparedBy: escapeHtml(input?.preparedBy ?? ''),
    showSign: true,
    showStamp: false,
  };
}

export function lpoHasColumn(document: Pick<LpoDocument, 'columns'>, kind: LpoColumnKind) {
  return document.columns.some((column) => column.kind === kind);
}

/** Column widths in percent of the table, summing to 100. */
export function lpoColumnWidths(document: Pick<LpoDocument, 'columns' | 'widths'>) {
  const stored = document.widths ?? {};
  const values = document.columns.map((column) => {
    const number = Number(stored[column.id]);
    return Number.isFinite(number) && number >= 4 ? number : DEFAULT_WIDTH[column.kind];
  });
  const sum = values.reduce((total, value) => total + value, 0) || 1;
  return Object.fromEntries(document.columns.map((column, index) => [column.id, (values[index] / sum) * 100]));
}

// ---------------------------------------------------------------- money

/** Whole minor units (fils, cents) of an amount, rounded as the supplier bill is. */
function toMinor(amount: number, decimals: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round((amount + Number.EPSILON) * 10 ** decimals);
}

/** A default currency price in the sheet's currency. Rates keep up to 4 decimal places. */
export function lpoPrice(price: number, sheet: { currency?: DocumentCurrency }): string {
  return priceInDocument(price, sheet, 4);
}

function lpoFilledIn(row: LpoRow, sheet: { currency?: DocumentCurrency }): boolean {
  const price = readNumber(row.unitPrice);
  return row.pricedFrom !== undefined && price != null && price === readNumber(lpoPrice(row.pricedFrom, sheet));
}

/** A rate changed by the system: its default currency price goes through the same change, so nothing is rounded twice. */
export function changeLpoRate(row: LpoRow, sheet: { currency?: DocumentCurrency }, change: (price: string) => string): LpoRow {
  if (row.pricedFrom === undefined || !lpoFilledIn(row, sheet)) return { ...row, unitPrice: change(row.unitPrice) };
  const text = change(String(row.pricedFrom));
  const base = readNumber(text);
  if (!base) return { ...row, unitPrice: change(row.unitPrice) };
  return { ...row, pricedFrom: base, unitPrice: isForeign(sheet.currency) ? lpoPrice(base, sheet) : text };
}

/** Puts the sheet in another currency, or at another rate. Rates filled in from the system are converted; typed ones stay. */
export function withLpoCurrency(document: LpoDocument, currency: DocumentCurrency | undefined): LpoDocument {
  const next: LpoDocument = { ...document };
  delete next.currency;
  if (currency) next.currency = currency;
  next.rows = document.rows.map((row) => (
    row.pricedFrom !== undefined && lpoFilledIn(row, document) ? { ...row, unitPrice: lpoPrice(row.pricedFrom, next) } : row
  ));
  return next;
}

export type LpoRowMoney = { quantity: number; unitCost: number; totalFils: number; vatFils: number };

/** A row is priced when it has a quantity above zero and a rate of zero or more. Others are text rows. */
export function lpoRowMoney(row: LpoRow, includeVat: boolean, vatHundredths: number | null | undefined, decimals = 2): LpoRowMoney | null {
  const rawQuantity = readNumber(row.quantity);
  const rawPrice = readNumber(row.unitPrice);
  if (rawQuantity == null || rawQuantity <= 0 || rawPrice == null || rawPrice < 0) return null;
  const quantity = Math.round(rawQuantity * 1000) / 1000;
  const unitCost = Math.round(rawPrice * 10000) / 10000;
  if (quantity <= 0) return null;
  const totalFils = toMinor(quantity * unitCost, decimals);
  return { quantity, unitCost, totalFils, vatFils: includeVat ? vatFils(totalFils, vatHundredths ?? 0) : 0 };
}

export type LpoTotals = { subtotalFils: number; vatFils: number; totalFils: number };

/** VAT goes on the whole subtotal (as the server stores it); the per-row VAT column is for reading only. */
export function lpoTotals(document: LpoDocument, vatHundredths: number | null | undefined): LpoTotals {
  const subtotal = document.rows.reduce((sum, row) => {
    const money = lpoRowMoney(row, false, null);
    return sum + (money ? money.quantity * money.unitCost : 0);
  }, 0);
  const subtotalFils = toMinor(subtotal, documentDecimals(document));
  const vat = document.includeVat ? vatFils(subtotalFils, vatHundredths ?? 0) : 0;
  return { subtotalFils, vatFils: vat, totalFils: subtotalFils + vat };
}

/** The total as it is on a sheet in another currency, such as "USD 1,050.00". Null in the default currency. */
export function lpoForeignTotal(document: LpoDocument | null | undefined, vatHundredths: number | null | undefined): string | null {
  if (!document || !isForeign(document.currency) || vatHundredths == null) return null;
  return `${document.currency.code} ${filsText(lpoTotals(document, vatHundredths).totalFils, documentDecimals(document))}`;
}

/** "Nine Thousand … and Sixty Fils Only", following the total until the user writes their own. */
export function lpoAmountWords(totalFils: number, code = FALLBACK_CURRENCY) {
  const words = filsInWords(totalFils, code);
  if (!words) return '';
  const sentence = words.toLowerCase().replace(/\b[a-z]/g, (letter) => letter.toUpperCase()).replace(/\bAnd\b/g, 'and');
  // Names such as US Dollars keep their capitals.
  const units = findCurrency(code)?.units;
  return units ? sentence.replace(new RegExp(`\\b${units}\\b`, 'i'), units) : sentence;
}

export function syncLpoWords(document: LpoDocument, vatHundredths: number | null | undefined): LpoDocument {
  if (document.amountWordsCustomized) return document;
  const amountWords = lpoAmountWords(lpoTotals(document, vatHundredths).totalFils, documentCode(document));
  return amountWords === document.amountWords ? document : { ...document, amountWords };
}

// ---------------------------------------------------------------- lines for the server

export type LpoLineFromSheet = {
  materialId: string;
  quantity: number;
  quantityUomId: string | null;
  unitCost: number;
  warehouseId: string;
};

function rowHasNumbers(row: LpoRow) {
  return Boolean(row.quantity.trim() || row.unitPrice.trim());
}

/**
 * What stops the sheet from saving, in words, or null when it can save.
 * A row with a material or a quantity is an item row and needs the rest; a row with only text is fine.
 */
export function lpoSheetProblem(document: LpoDocument): string | null {
  const seen = new Set<string>();
  let items = 0;
  for (const [index, row] of document.rows.entries()) {
    const label = `Row ${index + 1}`;
    if (!row.materialId && !rowHasNumbers(row)) continue;
    if (!row.materialId) return `${label}: type the item name and pick the material from the list`;
    const quantity = readNumber(row.quantity);
    if (quantity == null || quantity <= 0) return `${label}: enter a quantity`;
    const price = readNumber(row.unitPrice);
    if (price == null || price < 0) return `${label}: enter a rate`;
    if (seen.has(row.materialId)) return `${label}: this material is already on the LPO. Merge the two rows.`;
    seen.add(row.materialId);
    items += 1;
  }
  if (!items) return 'Add at least one item with a material and quantity';
  if (!document.warehouseId && document.rows.some((row) => row.materialId && !row.warehouseId)) return 'Choose the warehouse to receive into';
  return null;
}

/** Item rows become LPO lines, in sheet order. */
export function linesFromLpoDocument(document: LpoDocument): LpoLineFromSheet[] {
  return document.rows.flatMap((row) => {
    const money = lpoRowMoney(row, false, null);
    if (!row.materialId || !money) return [];
    return [{
      materialId: row.materialId,
      quantity: money.quantity,
      quantityUomId: row.quantityUomId || null,
      unitCost: money.unitCost,
      warehouseId: document.warehouseId || row.warehouseId,
    }];
  });
}

// ---------------------------------------------------------------- reading and cleaning

function text(value: unknown, max = 200_000): string {
  return sanitizeRichText(typeof value === 'string' ? value : '').slice(0, max);
}

function shortText(value: unknown, max: number): string {
  return (typeof value === 'string' ? value : '').slice(0, max);
}

function cleanKey(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  return /^[A-Za-z0-9_-]{1,80}$/.test(raw) ? raw : '';
}

function cleanId(value: unknown): string {
  return cleanKey(value) || newId();
}

function cleanDay(value: unknown) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '';
}

function cleanShade(value: unknown): string | undefined {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : undefined;
}

function cleanColumns(value: unknown): LpoColumn[] {
  const input = Array.isArray(value) ? value : [];
  const seen = new Set<string>();
  const columns: LpoColumn[] = [];
  let custom = 0;
  for (const entry of input) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const kind = record.kind as LpoColumnKind;
    if (!(kind in DEFAULT_WIDTH)) continue;
    if (kind === 'custom') {
      if (custom >= LIMITS.custom) continue;
      const id = cleanId(record.id);
      if (seen.has(id) || id in FIXED_COLUMNS) continue;
      custom += 1;
      seen.add(id);
      columns.push({ id, kind, name: plainText(String(record.name ?? '')).slice(0, 60) || 'Column' });
      continue;
    }
    if (seen.has(kind)) continue;
    seen.add(kind);
    columns.push({ id: kind, kind, name: plainText(String(record.name ?? '')).slice(0, 60) || FIXED_COLUMNS[kind] });
  }
  for (const kind of LPO_REQUIRED_COLUMNS) {
    if (seen.has(kind)) continue;
    const column = lpoFixedColumn(kind as Exclude<LpoColumnKind, 'custom'>);
    if (kind === 'total') columns.push(column);
    else columns.splice(Math.max(0, columns.findIndex((entry) => entry.kind === 'total')), 0, column);
    seen.add(kind);
  }
  return columns.slice(0, LIMITS.columns);
}

function cleanSizes(value: unknown, keys: string[]) {
  if (!value || typeof value !== 'object') return undefined;
  const allowed = new Set(keys);
  const next: Record<string, number> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!allowed.has(key)) continue;
    const number = Number(raw);
    if (!Number.isFinite(number)) continue;
    next[key] = Math.min(80, Math.max(4, Math.round(number * 10) / 10));
  }
  return Object.keys(next).length ? next : undefined;
}

function cleanRows(value: unknown, columns: LpoColumn[]): LpoRow[] {
  const customIds = columns.filter((column) => column.kind === 'custom').map((column) => column.id);
  const input = Array.isArray(value) ? value.slice(0, LIMITS.rows) : [];
  return input.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const record = entry as Record<string, unknown>;
    const extrasIn = record.extras && typeof record.extras === 'object' ? record.extras as Record<string, unknown> : {};
    const shade = cleanShade(record.shade);
    return [{
      id: cleanId(record.id),
      description: text(record.description),
      materialId: cleanKey(record.materialId),
      materialName: plainText(shortText(record.materialName, 300)).slice(0, 200),
      quantityUomId: cleanKey(record.quantityUomId),
      warehouseId: cleanKey(record.warehouseId),
      unit: shortText(record.unit, 20),
      quantity: shortText(record.quantity, LIMITS.number),
      unitPrice: shortText(record.unitPrice, LIMITS.number),
      extras: Object.fromEntries(customIds.map((id) => [id, text(extrasIn[id], 20_000)])),
      ...(typeof record.pricedFrom === 'number' && record.pricedFrom > 0 && Number.isFinite(record.pricedFrom) ? { pricedFrom: record.pricedFrom } : {}),
      ...(shade ? { shade } : {}),
    }];
  });
}

function cleanPairs(value: unknown, limit: number): LpoInfoRow[] {
  const input = Array.isArray(value) ? value.slice(0, limit) : [];
  return input.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const row = entry as Record<string, unknown>;
    return [{ id: cleanId(row.id), label: text(row.label, 2000), value: text(row.value, 20_000) }];
  });
}

export function isLpoDocument(value: unknown): value is LpoDocument {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Partial<LpoDocument>;
  return record.kind === 'lpo' && Array.isArray(record.rows) && Array.isArray(record.columns);
}

/** Checks the shape and cleans every rich text field. Null when it is not an LPO sheet. */
export function readLpoDocument(value: unknown): LpoDocument | null {
  if (!isLpoDocument(value)) return null;
  const record = value as LpoDocument & Record<string, unknown>;
  const columns = cleanColumns(record.columns);
  const supplier = record.supplier && typeof record.supplier === 'object' ? record.supplier : ({} as LpoSupplier);
  const sectionsIn = Array.isArray(record.sections) ? record.sections.slice(0, LIMITS.sections) : [];
  const document: LpoDocument = {
    kind: 'lpo',
    version: 1,
    title: text(record.title, 2000),
    date: cleanDay(record.date),
    expectedDate: cleanDay(record.expectedDate),
    infoRows: cleanPairs(record.infoRows, LIMITS.infoRows),
    supplier: {
      name: text(supplier.name, 5000),
      address: text(supplier.address, 5000),
      contact: text(supplier.contact, 5000),
      trn: text(supplier.trn, 2000),
    },
    shipTo: text(record.shipTo, 20_000),
    warehouseId: cleanKey(record.warehouseId),
    companyTrn: shortText(record.companyTrn, 40),
    terms: cleanPairs(record.terms, LIMITS.terms),
    columns,
    rows: cleanRows(record.rows, columns),
    includeVat: record.includeVat !== false,
    amountWords: text(record.amountWords, 5000),
    sections: sectionsIn.flatMap((entry) => {
      if (!entry || typeof entry !== 'object') return [];
      const row = entry as Record<string, unknown>;
      return [{ id: cleanId(row.id), type: 'blank' as const, name: text(row.name, 5000), body: text(row.body) }];
    }),
    preparedBy: text(record.preparedBy, 2000),
    showSign: record.showSign !== false,
    showStamp: record.showStamp === true,
  };
  const widths = cleanSizes(record.widths, columns.map((column) => column.id));
  if (widths) document.widths = widths;
  const rowHeights = cleanSizes(record.rowHeights, ['header', ...document.rows.map((row) => row.id)]);
  if (rowHeights) document.rowHeights = rowHeights;
  const currency = cleanDocumentCurrency(record.currency);
  if (currency) document.currency = currency;
  if (record.amountWordsCustomized === true) document.amountWordsCustomized = true;
  const fileName = shortText(record.fileName, 180).trim();
  if (fileName) document.fileName = fileName;
  return document;
}

/** Same sheet, ignoring empty-field and picture-tag noise, so a refetch is not another save. */
export function lpoAutosaveKey(fields: Record<string, string | boolean | null>, document: LpoDocument | null) {
  if (!document) return '';
  const loose = JSON.parse(JSON.stringify(document), (_key, value) => (typeof value === 'string' ? looseHtml(value) : value));
  return JSON.stringify({ fields, document: readLpoDocument(loose) });
}

// ---------------------------------------------------------------- older LPOs

export type LpoRecordSource = {
  orderDate: string;
  expectedDate: string | null;
  notes: string | null;
  includeTax: boolean;
  supplier?: LpoSupplierInfo | null;
  supplierName: string;
  company: LpoCompanyInfo;
  lines: Array<{
    materialId: string;
    materialName: string;
    unit: string;
    quantity: number;
    quantityUomId: string | null;
    unitCost: number;
    warehouseId: string;
  }>;
  document?: unknown;
};

/** A sheet for an LPO saved before the editor existed, built from its lines. */
export function documentFromLpo(source: LpoRecordSource): LpoDocument {
  const base = emptyLpoDocument({
    date: source.orderDate.slice(0, 10),
    company: source.company,
    includeVat: source.includeTax,
    warehouseId: source.lines[0]?.warehouseId ?? '',
  });
  const notes = source.notes?.trim();
  return {
    ...base,
    expectedDate: source.expectedDate?.slice(0, 10) ?? '',
    supplier: supplierBox(source.supplier ?? { name: source.supplierName }),
    rows: source.lines.length
      ? source.lines.map((line) => ({
          ...emptyLpoRow(),
          description: escapeHtml(line.materialName),
          materialId: line.materialId,
          materialName: line.materialName,
          quantityUomId: line.quantityUomId ?? '',
          // One warehouse per LPO: every line goes to the LPO warehouse on the next save.
          warehouseId: '',
          unit: line.unit,
          quantity: String(line.quantity),
          unitPrice: line.unitCost.toFixed(2),
        }))
      : [emptyLpoRow()],
    sections: notes ? [{ id: newId(), type: 'blank', name: 'Notes', body: htmlLines(notes) }] : [],
  };
}

/** The sheet saved on the LPO, or one built from its lines when it was made in the older form. */
export function lpoSheetOf(source: LpoRecordSource): LpoDocument {
  return readLpoDocument(source.document) ?? documentFromLpo(source);
}

export function lpoFileName(document: Pick<LpoDocument, 'fileName' | 'supplier'>, number: string) {
  if (document.fileName) return document.fileName;
  const parts = [number, plainText(document.supplier.name)].filter(Boolean);
  return parts.join(' ').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150) || 'LPO';
}

// ---------------------------------------------------------------- linking a material

export type LpoMaterialPick = { id: string; name: string; unit: string; quantityUomId?: string; warehouseId?: string | null; unitPrice: string };

/**
 * Links a row to the material picked from the suggestions. The typed first line becomes the material
 * name; any further lines (size, brand) stay. Unit and rate fill in when the row has none yet, and an
 * LPO with no warehouse takes the material's usual one.
 */
export function linkLpoMaterial(document: LpoDocument, rowId: string, material: LpoMaterialPick): LpoDocument {
  let changed = false;
  const rows = document.rows.map((row) => {
    if (row.id !== rowId) return row;
    changed = true;
    const rest = row.materialId ? [] : richLines(row.description).slice(1);
    const description = row.materialId && plainText(row.description).trim() !== row.materialName.trim()
      ? row.description
      : [escapeHtml(material.name), ...rest.map(escapeHtml)].join('<br>');
    // The material's price is in the default currency.
    const price = readNumber(material.unitPrice);
    const fills = !row.unitPrice.trim() && price != null && price > 0;
    return {
      ...row,
      materialId: material.id,
      materialName: material.name,
      description,
      quantityUomId: material.quantityUomId ?? '',
      unit: material.unit,
      ...(fills ? { unitPrice: isForeign(document.currency) ? lpoPrice(price, document) : material.unitPrice, pricedFrom: price } : {}),
    };
  });
  if (!changed) return document;
  return { ...document, rows, warehouseId: document.warehouseId || material.warehouseId || '' };
}

/** Takes the link off a row; the text on the sheet stays. */
export function unlinkLpoMaterial(document: LpoDocument, rowId: string): LpoDocument {
  return {
    ...document,
    rows: document.rows.map((row) => (row.id === rowId ? { ...row, materialId: '', materialName: '', quantityUomId: '', warehouseId: '' } : row)),
  };
}
