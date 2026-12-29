/**
 * The proforma A4 sheet, kept as JSON on SalesInvoice.document (same idea as SalesQuery.quotationDocument).
 * Money on the sheet is worked out in whole minor units (fils) of the sheet's own currency with the same helpers the server posts with, so the sheet and
 * the saved totals agree. The server rebuilds SalesInvoiceLine and SalesInvoiceDeduction rows from it.
 */
import { DEFAULT_TRN, looseHtml, moneyWordsUnderThousand, plainText, sameRichText, sanitizeRichText, type RichText } from '@/lib/sales/quotationDocument';
import { sameWords, stillNamesMaterial, type StockChoice } from '@/lib/sales/invoiceStockRules';
import type { MatchedMaterial } from '@/lib/materials/matchMaterial';
import { visibleMaterialName, productLabel, type NamedMaterial } from '@/lib/materials/materialNames';
import { isNonStock } from '@/lib/materials/nonStock';
import { amountDueFils, lineTotalFils, proformaVatFils } from '@/lib/sales/invoicePosting';
import { FALLBACK_CURRENCY, currencyDecimals, findCurrency } from '@/lib/money/currencies';
import { cleanDocumentCurrency, documentCode, documentDecimals, isForeign, priceInDocument, type DocumentCurrency } from '@/lib/money/documentCurrency';

export type ProformaColumnKind = 'sl' | 'product' | 'description' | 'unit' | 'quantity' | 'unitPrice' | 'percent' | 'total' | 'custom';

export type ProformaColumn = { id: string; kind: ProformaColumnKind; name: string };

export type ProformaRow = {
  id: string;
  /** What the material list was searched by: its IDs, name, external name or description. Plain text, never on the PDF. */
  product?: string;
  description: RichText;
  unit: string;
  quantity: string;
  unitPrice: string;
  percent: string;
  extras: Record<string, RichText>;
  /** The default currency price the unit price was filled from, so it can follow the sheet's currency and rate. */
  pricedFrom?: number;
  /** Row background, such as #dbeafe. Empty for none. */
  shade?: string;
  /**
   * The material picked for this row, and what the Product column showed then. The link holds while Product still
   * says that. A row saved before the Product column holds it while the description starts with the name.
   */
  materialId?: string;
  materialName?: string;
  /** The picked material is Non-Stock, so the row may be sold at 0.00. */
  nonStock?: boolean;
  /** Set when the user ticked or unticked the row's stock on an invoice. Missing goes by the usual rule. */
  stock?: StockChoice;
};

export type ProformaInfoRow = { id: string; label: RichText; value: RichText };

export type ProformaDeductionRow = {
  id: string;
  label: RichText;
  amount: string;
  /** Set on a row that came from a recorded payment for the job. Its amount follows that payment. */
  source?: string;
};

export type ProformaCustomer = {
  name: RichText;
  address: RichText;
  trn: RichText;
  contact: RichText;
  phone: RichText;
};

/** Where a custom section below the info table sits: after the info table, the items, the totals, or (missing) at the end. */
export type SectionAnchor = 'header' | 'items' | 'totals' | 'end';

/**
 * A custom section in the sheet's flow (bank details, terms, anything). It moves between the sheet's parts like a
 * paragraph in Word and can be sized and framed like the info table's sections.
 * savedId: the saved section it was added from.
 */
export type ProformaSection = {
  id: string;
  type: 'blank';
  name: RichText;
  body: RichText;
  gapMm?: number;
  savedId?: string;
  /** The part it follows. Missing means the end, after the totals and notes. */
  after?: Exclude<SectionAnchor, 'end'>;
  bordered?: boolean;
  /** Width as a share of the page, 20 to 100. Missing means the full width. */
  widthPct?: number;
  /** Least height in mm. It still grows with its text. */
  heightMm?: number;
  /** Blank space above it in mm, when dropped lower than the last part of the sheet. */
  spaceMm?: number;
};

export function sectionAnchor(section: { after?: string }): SectionAnchor {
  return section.after === 'header' || section.after === 'items' || section.after === 'totals' ? section.after : 'end';
}

/** Moves a custom section to after a part of the sheet (first among the sections there), or right after another section. */
export function moveSheetSection(sections: ProformaSection[], id: string, place: { anchor: SectionAnchor; afterSection?: string }): ProformaSection[] {
  const section = sections.find((entry) => entry.id === id);
  if (!section) return sections;
  const rest = sections.filter((entry) => entry.id !== id);
  const moved: ProformaSection = { ...section };
  if (place.anchor === 'end') delete moved.after;
  else moved.after = place.anchor;
  const anchor = place.afterSection ? rest.findIndex((entry) => entry.id === place.afterSection) : -1;
  const first = rest.findIndex((entry) => sectionAnchor(entry) === place.anchor);
  const index = anchor >= 0 ? anchor + 1 : first >= 0 ? first : rest.length;
  rest.splice(index, 0, moved);
  return rest;
}

/** Sets the blank space above a custom section of the sheet; under 1mm means none. */
export function spaceSheetSection(section: ProformaSection, spaceMm: number): ProformaSection {
  const next: ProformaSection = { ...section };
  const space = Math.round(Math.min(INFO_MAX_HEIGHT_MM, Number(spaceMm) || 0) * 2) / 2;
  if (space >= 1) next.spaceMm = space;
  else delete next.spaceMm;
  return next;
}

/**
 * A custom section in the info table. It sits in the flow of a column, under that column's lines, like a
 * paragraph in a Word document: dragging it to another spot moves the other sections aside.
 */
export type ProformaInfoBox = {
  id: string;
  title: RichText;
  body: RichText;
  bordered?: boolean;
  /** The customer side of the table. Missing means the left side, with Date, LPO and the info rows. */
  column?: 'right';
  /**
   * The line of its column it sits under ('top' for above the first line), so it can go between the lines
   * like a paragraph. Missing means after the column's last line.
   */
  after?: string;
  /** Width as a share of its column, 20 to 100. Missing means the full column. */
  widthPct?: number;
  /** Least height in mm, set by dragging its bottom edge. It still grows with its text. */
  heightMm?: number;
  /** Blank space above it in mm, when dropped lower than its column's last line, like empty lines in Word. */
  gapMm?: number;
  /** The saved section it was added from, so its text can be kept as data when that one has Store data on. */
  savedId?: string;
};

export type InfoColumn = 'left' | 'right';

/** Header lines the user can take off the sheet from the Info panel. */
export const HEADER_FIELDS = [
  { key: 'trn', label: 'TRN line' },
  { key: 'lpo', label: 'LPO No' },
  { key: 'proforma', label: 'Pro. Inv No' },
  { key: 'wo', label: 'W.O No' },
  { key: 'address', label: 'P.O Box' },
  { key: 'customerTrn', label: 'Customer TRN' },
  { key: 'contact', label: 'Contact person' },
  { key: 'phone', label: 'Tel' },
  { key: 'project', label: 'Project' },
] as const;

export type ProformaHeaderField = (typeof HEADER_FIELDS)[number]['key'];

const INFO_MAX_HEIGHT_MM = 160;

export type ProformaDocument = {
  kind: 'proforma';
  version: 1;
  title: RichText;
  trn: string;
  date: string;
  lpoNumber: RichText;
  woNumber: RichText;
  /** Extra label + value rows under the left info box, such as Quotation No or Payment term. */
  infoRows: ProformaInfoRow[];
  customer: ProformaCustomer;
  project: RichText;
  columns: ProformaColumn[];
  widths?: Record<string, number>;
  rows: ProformaRow[];
  includeVat: boolean;
  deductions: ProformaDeductionRow[];
  /** Recorded payments the user took off this sheet, so choosing the job again does not bring them back. */
  skippedPayments?: string[];
  amountWords: RichText;
  amountWordsCustomized?: boolean;
  note: RichText;
  noteCustomized?: boolean;
  notes: RichText;
  showReceiver: boolean;
  showStamp: boolean;
  /** False when the user took the Note box off the sheet. Missing means shown. */
  showNote?: boolean;
  /** Row heights in mm the user dragged, by row id; 'header' is the column titles. Missing means auto. */
  rowHeights?: Record<string, number>;
  /** Custom sections (bank details, terms, anything) printed after the totals. */
  sections: ProformaSection[];
  /** Free text boxes in the Info area, above the item table. */
  infoBoxes?: ProformaInfoBox[];
  /** Width of the info table's left column, in percent. Missing means the standard 42. */
  infoSplitPct?: number;
  /** Height the user gave the info rows by dragging the line under them, in mm. Never less than their text. */
  infoRowsMm?: number;
  /** Header lines taken off the sheet. */
  hiddenFields?: ProformaHeaderField[];
  fileName?: string;
  /** The currency the sheet is written in and its exchange rate. Missing means AED. */
  currency?: DocumentCurrency;
};

export const PROFORMA_TITLE = 'PROFORMA INVOICE';
export const INVOICE_TITLE = 'TAX INVOICE';
/** The invoice title before it became TAX INVOICE. Sheets saved with it show the new title. */
const OLD_INVOICE_TITLE = 'INVOICE';

/** The invoice title, unless the user wrote their own. The proforma title and the older INVOICE title become TAX INVOICE. */
export function withInvoiceTitle(document: ProformaDocument): ProformaDocument {
  const typed = plainText(document.title).trim().toUpperCase();
  if (typed && typed !== PROFORMA_TITLE && typed !== OLD_INVOICE_TITLE) return document;
  return document.title === INVOICE_TITLE ? document : { ...document, title: INVOICE_TITLE };
}

/** The proforma title on an invoice sheet shown as its proforma (an older proforma that was converted in place). */
export function withProformaTitle(document: ProformaDocument): ProformaDocument {
  const typed = plainText(document.title).trim().toUpperCase();
  if (typed && typed !== INVOICE_TITLE && typed !== OLD_INVOICE_TITLE) return document;
  return { ...document, title: PROFORMA_TITLE };
}

/**
 * The sheet a proforma becomes when it turns into an invoice: same layout and rows,
 * the invoice title (unless the user wrote their own) and the invoice date.
 */
export function invoiceSheetFrom(document: ProformaDocument, invoiceDate: string): ProformaDocument {
  return { ...withInvoiceTitle(document), date: invoiceDate };
}

/** The unit as the system writes it ("sqm" gives "SQM"). Null when the system has no such unit. */
export function matchUnit(typed: string, units: string[]): string | null {
  const needle = typed.trim().toLowerCase();
  if (!needle) return '';
  return units.find((unit) => unit.trim().toLowerCase() === needle) ?? null;
}
export const UNIT_SUGGESTIONS = ['NOS', 'SQM', 'LM', 'LS', 'SET', 'KG', 'M3', 'PCS'];
export const ROW_SHADES = ['#dbeafe', '#dcfce7', '#fef9c3', '#fde2e2', '#ede9fe', '#e5e7eb'];

const FIXED_COLUMNS: Record<Exclude<ProformaColumnKind, 'custom'>, string> = {
  sl: 'SL. NO',
  product: 'PRODUCT',
  description: 'ITEM DESCRIPTION',
  unit: 'UNIT',
  quantity: 'QUANTITY',
  unitPrice: 'UNIT PRICE',
  percent: 'PERCENTAGE',
  total: 'TOTAL VALUE',
};

/** The item and money columns. They can move but never leave the table. */
export const REQUIRED_COLUMNS: ProformaColumnKind[] = ['product', 'description', 'quantity', 'unitPrice', 'total'];
/** Columns the user can add back after removing them. */
export const OPTIONAL_COLUMNS: Array<Exclude<ProformaColumnKind, 'custom' | 'product' | 'description' | 'quantity' | 'unitPrice' | 'total'>> = ['sl', 'unit', 'percent'];

const DEFAULT_WIDTH: Record<ProformaColumnKind, number> = {
  sl: 5,
  product: 16,
  description: 45,
  unit: 7,
  quantity: 10,
  unitPrice: 12,
  percent: 12,
  total: 14,
  custom: 11,
};

const LIMITS = { rows: 300, columns: 12, custom: 4, deductions: 50, infoRows: 20, sections: 20, number: 30 };

function newId() {
  return typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `id-${Math.random().toString(36).slice(2)}`;
}

function fixedColumnName(kind: Exclude<ProformaColumnKind, 'custom'>, code: string) {
  return kind === 'unitPrice' || kind === 'total' ? `${FIXED_COLUMNS[kind]} (${code})` : FIXED_COLUMNS[kind];
}

export function fixedColumn(kind: Exclude<ProformaColumnKind, 'custom'>, code = FALLBACK_CURRENCY): ProformaColumn {
  return { id: kind, kind, name: fixedColumnName(kind, code) };
}

export function customColumn(name = 'COLUMN'): ProformaColumn {
  return { id: newId(), kind: 'custom', name };
}

export function emptyProformaRow(): ProformaRow {
  return { id: newId(), product: '', description: '', unit: '', quantity: '', unitPrice: '', percent: '100', extras: {} };
}

/**
 * The unit price a row takes when a material is picked: the material's sale price. A price the user
 * typed stays. One an earlier pick filled in follows the new material, blank when it has no sale price. A Non-Stock
 * material starts at 0.00.
 */
export function pickedUnitPrice(
  current: string,
  earlierFill: string | undefined,
  salePrice: number | null | undefined,
  nonStock = false,
  sheet: { currency?: DocumentCurrency } = {},
): string {
  const typed = current.trim();
  if (typed && typed !== earlierFill) return current;
  if (nonStock) return (0).toFixed(documentDecimals(sheet));
  return salePrice && salePrice > 0 ? priceInDocument(salePrice, sheet) : '';
}

/** True while the unit price is the one the system filled in, not one the user typed. */
export function isFilledIn(row: Pick<ProformaRow, 'unitPrice' | 'pricedFrom'>, sheet: { currency?: DocumentCurrency }): boolean {
  return row.pricedFrom !== undefined && row.unitPrice !== '' && row.unitPrice === priceInDocument(row.pricedFrom, sheet);
}

/** Marks a price the system filled in with the default currency price behind it. A typed price has none. */
export function withPriceSource(row: ProformaRow, unitPrice: string, base: number | null | undefined, sheet: { currency?: DocumentCurrency }): ProformaRow {
  const next: ProformaRow = { ...row, unitPrice };
  delete next.pricedFrom;
  return base && base > 0 && priceInDocument(base, sheet) === unitPrice ? { ...next, pricedFrom: base } : next;
}

/**
 * Puts the sheet in another currency, or at another rate. Prices filled in from the system are converted;
 * a price typed by hand stays as typed. The words and recorded payments are put in step by the caller.
 */
export function withCurrency(document: ProformaDocument, currency: DocumentCurrency | undefined): ProformaDocument {
  const before = documentCode(document);
  const next: ProformaDocument = { ...document };
  delete next.currency;
  if (currency) next.currency = currency;
  const after = documentCode(next);
  next.columns = document.columns.map((column) => (
    column.kind !== 'custom' && column.name === fixedColumnName(column.kind, before) ? { ...column, name: fixedColumnName(column.kind, after) } : column
  ));
  next.rows = document.rows.map((row) => (
    row.pricedFrom && row.unitPrice === priceInDocument(row.pricedFrom, document) ? { ...row, unitPrice: priceInDocument(row.pricedFrom, next) } : row
  ));
  return next;
}

/** Puts a picked material on a row: Product, the visible name as the description's first line, and the link by id. */
export function withPickedMaterial(row: ProformaRow, material: NamedMaterial & { id: string; stockType?: string }, search = ''): ProformaRow {
  const next: ProformaRow = { ...row };
  delete next.stock;
  delete next.nonStock;
  const product = productLabel(material, search);
  const rest = richLines(row.description).slice(1).map(escapeHtml);
  return { ...next, product, description: [escapeHtml(visibleMaterialName(material)), ...rest].join('<br>'), materialId: material.id, materialName: product, ...(isNonStock(material.stockType) ? { nonStock: true } : {}) };
}

/** Sets what Product says. An emptied Product lets go of the material. */
export function withProduct(row: ProformaRow, product: string): ProformaRow {
  const next: ProformaRow = { ...row, product };
  if (!product.trim()) {
    delete next.materialId;
    delete next.materialName;
    delete next.nonStock;
    delete next.stock;
  }
  return next;
}

export function emptyDeduction(): ProformaDeductionRow {
  return { id: newId(), label: 'PAYMENT RECEIVED ON DATED ', amount: '' };
}

export function emptyInfoRow(): ProformaInfoRow {
  return { id: newId(), label: 'Label', value: '' };
}

export function emptySection(): ProformaSection {
  return { id: newId(), type: 'blank', name: 'Section title', body: '' };
}

/** A new custom section for the info table. It goes at the end of the left column. */
export function emptyInfoBox(content?: { title: RichText; body: RichText }): ProformaInfoBox {
  return { id: newId(), title: content?.title ?? 'Title', body: content?.body ?? '' };
}

/** Sizes a custom section the way a Word text box is sized, within sensible limits. */
export function sizeInfoBox<T extends { widthPct?: number; heightMm?: number }>(box: T, size: { widthPct?: number; heightMm?: number }): T {
  const next: T = { ...box };
  const widthPct = Math.round(Math.min(100, Math.max(20, Number(size.widthPct ?? box.widthPct ?? 100))));
  if (widthPct < 100) next.widthPct = widthPct;
  else delete next.widthPct;
  const height = Number(size.heightMm ?? box.heightMm);
  if (Number.isFinite(height) && height >= 4) next.heightMm = Math.round(Math.min(INFO_MAX_HEIGHT_MM, height) * 2) / 2;
  else delete next.heightMm;
  return next;
}

function cleanSavedId(value: unknown) {
  return typeof value === 'string' && /^[\w-]{1,64}$/.test(value) ? value : undefined;
}

/** Sets the blank space above a custom section; under 1mm means none. */
export function spaceInfoBox(box: ProformaInfoBox, gapMm: number): ProformaInfoBox {
  const next: ProformaInfoBox = { ...box };
  const gap = Math.round(Math.min(INFO_MAX_HEIGHT_MM, Number(gapMm) || 0) * 2) / 2;
  if (gap >= 1) next.gapMm = gap;
  else delete next.gapMm;
  return next;
}

export function infoColumnOf(box: ProformaInfoBox): InfoColumn {
  return box.column === 'right' ? 'right' : 'left';
}

export type InfoBoxPlace = { column: InfoColumn; after?: string; afterBox?: string };

/**
 * Moves a custom section to a spot in the info table: under a line of a column (first among the sections
 * there), or right after another section.
 */
export function moveInfoBox(boxes: ProformaInfoBox[], id: string, place: InfoBoxPlace): ProformaInfoBox[] {
  const box = boxes.find((entry) => entry.id === id);
  if (!box) return boxes;
  const rest = boxes.filter((entry) => entry.id !== id);
  const moved: ProformaInfoBox = { ...box };
  if (place.column === 'right') moved.column = 'right';
  else delete moved.column;
  if (place.after) moved.after = place.after;
  else delete moved.after;
  const anchor = place.afterBox ? rest.findIndex((entry) => entry.id === place.afterBox) : -1;
  const first = rest.findIndex((entry) => infoColumnOf(entry) === place.column && entry.after === moved.after);
  const index = anchor >= 0 ? anchor + 1 : first >= 0 ? first : rest.length;
  rest.splice(index, 0, moved);
  return rest;
}

const INFO_SPLIT_DEFAULT = 42;

/** The info table's left column width in percent, kept between 20 and 80. */
export function infoSplitPct(document: Pick<ProformaDocument, 'infoSplitPct'>, value = document.infoSplitPct) {
  const pct = Number(value);
  if (!Number.isFinite(pct)) return INFO_SPLIT_DEFAULT;
  return Math.round(Math.min(80, Math.max(20, pct)) * 2) / 2;
}

/** A dragged info table height in mm, rounded to 0.5; undefined when it is nothing. */
export function infoHeightMm(value: unknown) {
  const mm = Number(value);
  if (!Number.isFinite(mm) || mm <= 0) return undefined;
  return Math.round(Math.min(INFO_MAX_HEIGHT_MM, mm) * 2) / 2;
}

export function isHidden(document: Pick<ProformaDocument, 'hiddenFields'>, key: ProformaHeaderField) {
  return Boolean(document.hiddenFields?.includes(key));
}

export function setFieldShown(document: ProformaDocument, key: ProformaHeaderField, shown: boolean): ProformaDocument {
  const hidden = new Set(document.hiddenFields ?? []);
  if (shown) hidden.delete(key);
  else hidden.add(key);
  const next: ProformaDocument = { ...document, hiddenFields: [...hidden] };
  if (!next.hiddenFields?.length) delete next.hiddenFields;
  return next;
}

export function emptyProformaDocument(input?: {
  date?: string;
  customer?: Partial<ProformaCustomer>;
  project?: string;
  lpoNumber?: string;
  woNumber?: string;
  includeVat?: boolean;
}): ProformaDocument {
  return {
    kind: 'proforma',
    version: 1,
    title: PROFORMA_TITLE,
    trn: DEFAULT_TRN,
    date: input?.date ?? '',
    lpoNumber: input?.lpoNumber ?? '',
    woNumber: input?.woNumber ?? '',
    infoRows: [],
    customer: { name: '', address: '', trn: '', contact: '', phone: '', ...input?.customer },
    project: input?.project ?? '',
    columns: (['sl', 'product', 'description', 'unit', 'quantity', 'unitPrice', 'total'] as const).map((kind) => fixedColumn(kind)),
    rows: [emptyProformaRow()],
    includeVat: input?.includeVat ?? true,
    deductions: [],
    amountWords: '',
    note: '',
    notes: '',
    showReceiver: true,
    showStamp: true,
    sections: [],
  };
}

export function hasColumn(document: Pick<ProformaDocument, 'columns'>, kind: ProformaColumnKind) {
  return document.columns.some((column) => column.kind === kind);
}

/** The columns that print. Product is only for finding the material in the system. */
export function paperColumns(columns: ProformaColumn[]) {
  return columns.filter((column) => column.kind !== 'product');
}

/**
 * Column widths in percent of the table, summing to 100. Product takes its share out of the description,
 * so every other column is as wide on screen as on the PDF, where the description has the whole of it.
 */
export function proformaColumnWidths(document: Pick<ProformaDocument, 'columns' | 'widths'>) {
  const stored = document.widths ?? {};
  const columns = paperColumns(document.columns);
  const values = columns.map((column) => {
    const number = Number(stored[column.id]);
    return Number.isFinite(number) && number >= 4 ? number : DEFAULT_WIDTH[column.kind];
  });
  const sum = values.reduce((total, value) => total + value, 0) || 1;
  const widths: Record<string, number> = Object.fromEntries(columns.map((column, index) => [column.id, (values[index] / sum) * 100]));
  if (columns.length === document.columns.length) return widths;
  const chosen = Number(stored.product);
  const product = Number.isFinite(chosen) && chosen >= 4
    ? Math.min(chosen, widths.description - 4)
    : Math.min(DEFAULT_WIDTH.product, widths.description * 0.4);
  return { ...widths, product, description: widths.description - product };
}

/** Widths as they are kept: the description with Product's share in it. */
export function keptColumnWidths(shown: Record<string, number>): Record<string, number> {
  return shown.product ? { ...shown, description: shown.description + shown.product } : shown;
}

// ---------------------------------------------------------------- money

/** A typed number such as "1,250.5" or "30%". Null when empty or not a number. */
export function readNumber(value: string | null | undefined): number | null {
  const text = String(value ?? '').replace(/,/g, '').trim().replace(/%$/, '').trim();
  if (!text) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

export type RowMoney = { quantity: number; unitPriceFils: number; percent: number; totalFils: number };

/**
 * A row is priced when it has a quantity and a unit price above zero. Others are text rows (headings, notes).
 * A row of a Non-Stock material counts at 0.00 too, also when its price is left blank.
 */
export function rowMoney(row: ProformaRow, usePercent: boolean, decimals = 2): RowMoney | null {
  const rawQuantity = readNumber(row.quantity);
  const free = Boolean(row.nonStock && rowMaterialId(row));
  const rawPrice = readNumber(row.unitPrice) ?? (free && !row.unitPrice.trim() ? 0 : null);
  if (rawQuantity == null || rawPrice == null || rawQuantity <= 0 || rawPrice < 0 || (rawPrice === 0 && !free)) return null;
  const quantity = Math.round(rawQuantity * 1000) / 1000;
  const unitPriceFils = Math.round(rawPrice * 10 ** decimals);
  const rawPercent = usePercent ? readNumber(row.percent) : 100;
  const percent = rawPercent == null ? 100 : Math.round(rawPercent * 1000) / 1000;
  if (quantity <= 0 || (unitPriceFils <= 0 && !free) || percent <= 0) return null;
  const totalFils = lineTotalFils(quantity, unitPriceFils, percent);
  return totalFils > 0 || free ? { quantity, unitPriceFils, percent, totalFils } : null;
}

export function deductionFils(row: ProformaDeductionRow, decimals = 2): number {
  const amount = readNumber(row.amount);
  if (amount == null || amount <= 0) return 0;
  return Math.round(amount * 10 ** decimals);
}

export type ProformaTotals = {
  subtotalFils: number;
  vatFils: number;
  grossFils: number;
  deductionFils: number;
  grandFils: number;
};

export function proformaTotals(document: ProformaDocument, vatHundredths: number | null | undefined): ProformaTotals {
  const usePercent = hasColumn(document, 'percent');
  const decimals = documentDecimals(document);
  const subtotalFils = document.rows.reduce((sum, row) => sum + (rowMoney(row, usePercent, decimals)?.totalFils ?? 0), 0);
  const vat = subtotalFils > 0 ? proformaVatFils(subtotalFils, document.includeVat, vatHundredths ?? undefined) : 0;
  const grossFils = subtotalFils + vat;
  const deductions = document.deductions.reduce((sum, row) => sum + deductionFils(row, decimals), 0);
  return { subtotalFils, vatFils: vat, grossFils, deductionFils: deductions, grandFils: amountDueFils(grossFils, deductions) };
}

/** The total as it is on a sheet in another currency, such as "USD 1,050.00". Null in the default currency. */
export function foreignTotalText(value: unknown, vatHundredths: number | null | undefined): string | null {
  const document = readProformaDocument(value);
  if (!document || !isForeign(document.currency) || vatHundredths == null) return null;
  return `${document.currency.code} ${filsText(proformaTotals(document, vatHundredths).grossFils, documentDecimals(document))}`;
}

export function filsText(fils: number, decimals = 2) {
  return (fils / 10 ** decimals).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

function wholeWords(value: number) {
  if (value <= 0) return 'Zero';
  const billions = Math.floor(value / 1_000_000_000);
  const millions = Math.floor((value % 1_000_000_000) / 1_000_000);
  const thousands = Math.floor((value % 1_000_000) / 1000);
  const rest = value % 1000;
  return [
    billions ? `${moneyWordsUnderThousand(billions)} Billion` : '',
    millions ? `${moneyWordsUnderThousand(millions)} Million` : '',
    thousands ? `${moneyWordsUnderThousand(thousands)} Thousand` : '',
    rest ? moneyWordsUnderThousand(rest) : '',
  ].filter(Boolean).join(' ');
}

/**
 * "SIX THOUSAND FIVE HUNDRED TEN ONLY", or with fils "… AND ONE FILS ONLY". Another currency than AED is
 * named: "ONE THOUSAND US DOLLARS AND FIFTY CENTS ONLY". Empty for zero.
 */
export function filsInWords(fils: number, code = FALLBACK_CURRENCY) {
  if (!Number.isInteger(fils) || fils <= 0) return '';
  const factor = 10 ** currencyDecimals(code);
  const whole = Math.floor(fils / factor);
  const rest = fils % factor;
  const currency = findCurrency(code);
  const unit = code === FALLBACK_CURRENCY ? '' : ` ${(currency?.units ?? code).toUpperCase()}`;
  const main = whole > 0 ? `${wholeWords(whole).toUpperCase()}${unit}` : '';
  const small = rest > 0 ? `${wholeWords(rest).toUpperCase()} ${(currency?.subunits ?? 'FILS').toUpperCase()}` : '';
  return `${[main, small].filter(Boolean).join(' AND ')} ONLY`;
}

/** "AED6510.00" with no thousands separator, as the sample note writes it. */
export function noteAmount(grandFils: number, decimals = 2) {
  return (grandFils / 10 ** decimals).toFixed(decimals);
}

export function defaultNote(grandFils: number, code = FALLBACK_CURRENCY) {
  if (grandFils <= 0) return '';
  return `Please release the payment Amount ${code}${noteAmount(grandFils, currencyDecimals(code))}/- (${filsInWords(grandFils, code)}) as per the LPO payment terms.`;
}

/** Keeps the in-words line and the note in step with the grand total until the user writes their own. */
export function syncProformaWords(document: ProformaDocument, vatHundredths: number | null | undefined): ProformaDocument {
  const { grandFils } = proformaTotals(document, vatHundredths);
  const amountWords = document.amountWordsCustomized ? document.amountWords : filsInWords(grandFils, documentCode(document));
  const note = document.noteCustomized ? document.note : defaultNote(grandFils, documentCode(document));
  if (amountWords === document.amountWords && note === document.note) return document;
  return { ...document, amountWords, note };
}

// ---------------------------------------------------------------- lines for the server

/** Rich text as lines: <br>, paragraphs and divs become line breaks. */
export function richLines(value: string | null | undefined): string[] {
  const text = String(value ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(p|div|li|h1|h2|h3|tr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
  return text.split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

export type ProformaLineFromSheet = {
  item: string;
  description: string | null;
  quantity: number;
  unitPrice: number;
  unit: string | null;
  percent: number;
  /** The linked material. Null for free text. */
  materialId: string | null;
  /** The user's tick for taking it out of stock. Null goes by the usual rule. */
  takeStock: boolean | null;
};

/** The material a row stands for, while the row still names it. */
export function rowMaterialId(row: Pick<ProformaRow, 'product' | 'description' | 'materialId' | 'materialName'>): string | null {
  if (!row.materialId || !row.materialName) return null;
  // Short IDs start alike ("12" and "123"), so Product has to say the whole of it.
  if (row.product?.trim()) return sameWords(row.product, row.materialName) ? row.materialId : null;
  return stillNamesMaterial(richLines(row.description)[0] ?? '', row.materialName) ? row.materialId : null;
}

/** Priced rows become invoice lines. The first line of the description is the item, the rest its description. */
export function linesFromDocument(document: ProformaDocument): ProformaLineFromSheet[] {
  const usePercent = hasColumn(document, 'percent');
  const useUnit = hasColumn(document, 'unit');
  const decimals = documentDecimals(document);
  const lines: ProformaLineFromSheet[] = [];
  document.rows.forEach((row, index) => {
    const money = rowMoney(row, usePercent, decimals);
    if (!money) return;
    const [first = '', ...rest] = richLines(row.description);
    const item = (first || `Item ${index + 1}`).slice(0, 200);
    const description = rest.join('\n').slice(0, 2000);
    lines.push({
      item,
      description: description || null,
      quantity: money.quantity,
      unitPrice: money.unitPriceFils / 10 ** decimals,
      unit: useUnit ? row.unit.trim().slice(0, 20) || null : null,
      percent: money.percent,
      materialId: rowMaterialId(row),
      takeStock: row.stock ? row.stock === 'take' : null,
    });
  });
  return lines;
}

/** Deduction rows with an amount. A row without a label is called "Payment received". */
export function deductionsFromDocument(document: ProformaDocument) {
  const decimals = documentDecimals(document);
  return document.deductions.flatMap((row) => {
    const fils = deductionFils(row, decimals);
    if (fils <= 0) return [];
    return [{ label: plainText(row.label).slice(0, 300) || 'Payment received', amount: fils / 10 ** decimals }];
  });
}

// ---------------------------------------------------------------- reading and cleaning

function text(value: unknown, max = 200_000): string {
  return sanitizeRichText(typeof value === 'string' ? value : '').slice(0, max);
}

function shortText(value: unknown, max: number): string {
  return (typeof value === 'string' ? value : '').slice(0, max);
}

function cleanId(value: unknown): string {
  const raw = typeof value === 'string' ? value : '';
  return /^[A-Za-z0-9_-]{1,80}$/.test(raw) ? raw : newId();
}

function cleanShade(value: unknown): string | undefined {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : undefined;
}

function cleanColumns(value: unknown, code: string): ProformaColumn[] {
  const input = Array.isArray(value) ? value : [];
  const seen = new Set<string>();
  const columns: ProformaColumn[] = [];
  let custom = 0;
  for (const entry of input) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const kind = record.kind as ProformaColumnKind;
    if (!(kind in DEFAULT_WIDTH)) continue;
    if (kind === 'custom') {
      if (custom >= LIMITS.custom) continue;
      const id = cleanId(record.id);
      if (seen.has(id) || id in FIXED_COLUMNS) continue;
      custom += 1;
      seen.add(id);
      columns.push({ id, kind, name: plainText(String(record.name ?? '')).slice(0, 60) || 'COLUMN' });
      continue;
    }
    if (seen.has(kind)) continue;
    seen.add(kind);
    columns.push({ id: kind, kind, name: plainText(String(record.name ?? '')).slice(0, 60) || fixedColumnName(kind, code) });
  }
  // Sheets saved before the Product column get it on the left of the description.
  if (!seen.has('product')) {
    columns.splice(Math.max(0, columns.findIndex((entry) => entry.kind === 'description')), 0, fixedColumn('product'));
    seen.add('product');
  }
  for (const kind of REQUIRED_COLUMNS) {
    if (!seen.has(kind)) {
      const column = fixedColumn(kind as Exclude<ProformaColumnKind, 'custom'>, code);
      if (kind === 'total') columns.push(column);
      else columns.splice(Math.max(0, columns.findIndex((entry) => entry.kind === 'total')), 0, column);
      seen.add(kind);
    }
  }
  return columns.slice(0, LIMITS.columns);
}

function cleanWidths(value: unknown, columns: ProformaColumn[]) {
  if (!value || typeof value !== 'object') return undefined;
  const allowed = new Set(columns.map((column) => column.id));
  const next: Record<string, number> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!allowed.has(key)) continue;
    const number = Number(raw);
    if (!Number.isFinite(number)) continue;
    next[key] = Math.min(80, Math.max(4, Math.round(number * 10) / 10));
  }
  return Object.keys(next).length ? next : undefined;
}

function cleanRowHeights(value: unknown, keys: string[]) {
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

function cleanRows(value: unknown, columns: ProformaColumn[]): ProformaRow[] {
  const customIds = columns.filter((column) => column.kind === 'custom').map((column) => column.id);
  const input = Array.isArray(value) ? value.slice(0, LIMITS.rows) : [];
  return input.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const record = entry as Record<string, unknown>;
    const extrasIn = record.extras && typeof record.extras === 'object' ? record.extras as Record<string, unknown> : {};
    const shade = cleanShade(record.shade);
    const materialId = shortText(record.materialId, 80).trim();
    const materialName = shortText(record.materialName, 500).trim();
    const nonStock = record.nonStock === true;
    const stock = record.stock === 'take' || record.stock === 'keep' ? record.stock : undefined;
    const description = text(record.description);
    // A row linked before the Product column shows the name it was linked by.
    const product = typeof record.product === 'string'
      ? shortText(record.product, 2000)
      : materialId && stillNamesMaterial(richLines(description)[0] ?? '', materialName) ? materialName : '';
    return [{
      id: cleanId(record.id),
      product,
      description,
      unit: shortText(record.unit, 20),
      quantity: shortText(record.quantity, LIMITS.number),
      unitPrice: shortText(record.unitPrice, LIMITS.number),
      percent: shortText(record.percent, LIMITS.number) || '100',
      extras: Object.fromEntries(customIds.map((id) => [id, text(extrasIn[id], 20_000)])),
      ...(typeof record.pricedFrom === 'number' && record.pricedFrom > 0 && Number.isFinite(record.pricedFrom) ? { pricedFrom: record.pricedFrom } : {}),
      ...(shade ? { shade } : {}),
      ...(materialId && materialName ? { materialId, materialName, ...(nonStock ? { nonStock } : {}), ...(stock ? { stock } : {}) } : {}),
    }];
  });
}

function cleanPairs<T>(value: unknown, limit: number, read: (record: Record<string, unknown>) => T): T[] {
  const input = Array.isArray(value) ? value.slice(0, limit) : [];
  return input.flatMap((entry) => (entry && typeof entry === 'object' ? [read(entry as Record<string, unknown>)] : []));
}

function cleanGap(value: unknown): number | undefined {
  if (value == null) return undefined;
  const number = Number(value);
  if (!Number.isFinite(number)) return undefined;
  return Math.min(80, Math.max(2, Math.round(number)));
}

export function isProformaDocument(value: unknown): value is ProformaDocument {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Partial<ProformaDocument>;
  return record.kind === 'proforma' && Array.isArray(record.rows) && Array.isArray(record.columns);
}

/** Checks the shape and cleans every rich text field. Null when it is not a proforma sheet. */
export function readProformaDocument(value: unknown): ProformaDocument | null {
  if (!isProformaDocument(value)) return null;
  const record = value as ProformaDocument & Record<string, unknown>;
  const currency = cleanDocumentCurrency(record.currency);
  const columns = cleanColumns(record.columns, documentCode({ currency }));
  const customer = record.customer && typeof record.customer === 'object' ? record.customer : ({} as ProformaCustomer);
  const date = typeof record.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(record.date) ? record.date : '';
  const document: ProformaDocument = {
    kind: 'proforma',
    version: 1,
    title: text(record.title, 2000),
    trn: shortText(record.trn, 40),
    date,
    lpoNumber: text(record.lpoNumber, 2000),
    woNumber: text(record.woNumber, 2000),
    infoRows: cleanPairs(record.infoRows, LIMITS.infoRows, (row) => ({ id: cleanId(row.id), label: text(row.label, 2000), value: text(row.value, 20_000) })),
    customer: {
      name: text(customer.name, 5000),
      address: text(customer.address, 5000),
      trn: text(customer.trn, 2000),
      contact: text(customer.contact, 5000),
      phone: text(customer.phone, 2000),
    },
    project: text(record.project, 20_000),
    columns,
    rows: cleanRows(record.rows, columns),
    includeVat: record.includeVat !== false,
    deductions: cleanPairs(record.deductions, LIMITS.deductions, (row) => {
      const source = shortText(row.source, 120).trim();
      return { id: cleanId(row.id), label: text(row.label, 2000), amount: shortText(row.amount, LIMITS.number), ...(source ? { source } : {}) };
    }),
    amountWords: text(record.amountWords, 5000),
    note: text(record.note, 20_000),
    notes: text(record.notes, 100_000),
    showReceiver: record.showReceiver !== false,
    showStamp: record.showStamp !== false,
    sections: cleanPairs(record.sections, LIMITS.sections, (row) => {
      const gapMm = cleanGap(row.gapMm);
      const savedId = cleanSavedId(row.savedId);
      const anchor = sectionAnchor({ after: typeof row.after === 'string' ? row.after : undefined });
      const section: ProformaSection = {
        id: cleanId(row.id),
        type: 'blank' as const,
        name: text(row.name, 5000),
        body: text(row.body),
        ...(gapMm != null ? { gapMm } : {}),
        ...(savedId ? { savedId } : {}),
        ...(anchor !== 'end' ? { after: anchor } : {}),
        ...(row.bordered === true ? { bordered: true } : {}),
      };
      return spaceSheetSection(sizeInfoBox(section, { widthPct: row.widthPct as number | undefined, heightMm: row.heightMm as number | undefined }), Number(row.spaceMm) || 0);
    }),
  };
  const widths = cleanWidths(record.widths, columns);
  const rowHeights = cleanRowHeights(record.rowHeights, ['header', ...document.rows.map((row) => row.id)]);
  if (rowHeights) document.rowHeights = rowHeights;
  const infoBoxes = cleanPairs(record.infoBoxes, LIMITS.sections, (row): ProformaInfoBox => spaceInfoBox(sizeInfoBox<ProformaInfoBox>({
    id: cleanId(row.id),
    title: text(row.title, 5000),
    body: text(row.body),
    ...(row.bordered === true ? { bordered: true } : {}),
    ...(row.column === 'right' ? { column: 'right' as const } : {}),
    ...(typeof row.after === 'string' && row.after.trim() ? { after: row.after.trim().slice(0, 80) } : {}),
    ...(cleanSavedId(row.savedId) ? { savedId: cleanSavedId(row.savedId) } : {}),
  }, { widthPct: row.widthPct as number | undefined, heightMm: row.heightMm as number | undefined }), Number(row.gapMm) || 0));
  // Left column first, then right, each in its own order.
  if (infoBoxes.length) document.infoBoxes = [...infoBoxes.filter((box) => !box.column), ...infoBoxes.filter((box) => box.column)];
  const fieldKeys = new Set<string>(HEADER_FIELDS.map((field) => field.key));
  const hiddenFields = Array.isArray(record.hiddenFields)
    ? [...new Set(record.hiddenFields.filter((key): key is ProformaHeaderField => typeof key === 'string' && fieldKeys.has(key)))]
    : [];
  if (hiddenFields.length) document.hiddenFields = hiddenFields;
  if (currency) document.currency = currency;
  if (record.showNote === false) document.showNote = false;
  if (widths) document.widths = widths;
  if (record.amountWordsCustomized === true) document.amountWordsCustomized = true;
  const rowsMm = infoHeightMm(record.infoRowsMm);
  if (rowsMm) document.infoRowsMm = rowsMm;
  if (record.infoSplitPct !== undefined) {
    const split = infoSplitPct({}, record.infoSplitPct as number);
    if (split !== INFO_SPLIT_DEFAULT) document.infoSplitPct = split;
  }
  if (record.noteCustomized === true) document.noteCustomized = true;
  const skipped = Array.isArray(record.skippedPayments)
    ? [...new Set(record.skippedPayments.flatMap((key) => (typeof key === 'string' && key.trim() ? [key.trim().slice(0, 120)] : [])))].slice(0, 200)
    : [];
  if (skipped.length) document.skippedPayments = skipped;
  const fileName = shortText(record.fileName, 180).trim();
  if (fileName) document.fileName = fileName;
  return document;
}

/** Same sheet, ignoring empty-field and picture-tag noise, so a refetch is not another save. */
export function proformaAutosaveKey(fields: Record<string, string | boolean | null>, document: ProformaDocument | null) {
  if (!document) return '';
  const loose = JSON.parse(JSON.stringify(document), (_key, value) => (typeof value === 'string' ? looseHtml(value) : value));
  return JSON.stringify({ fields, document: readProformaDocument(loose) });
}

// ---------------------------------------------------------------- job prefill and payments received

/** A payment already recorded for the job, as the sheet needs it. Its amount is in the default currency. */
export type ProformaPayment = { key: string; date: string; amountFils: number };

export function dayText(ymd: string) {
  const [year, month, day] = ymd.split('-');
  return year && month && day ? `${day}-${month}-${year}` : ymd;
}

/** A recorded payment in the sheet's currency. */
export function paymentAmount(payment: ProformaPayment, document: Pick<ProformaDocument, 'currency'>) {
  return priceInDocument(payment.amountFils / 100, document);
}

export function paymentRowLabel(payment: ProformaPayment) {
  return `PAYMENT RECEIVED ON DATED ${dayText(payment.date)}`;
}

/**
 * Brings the job's recorded payments onto the sheet as "PAYMENT RECEIVED ON DATED" rows.
 * A row the user removed stays off. A row whose payment was voided goes. Amounts follow the
 * recorded payment; typed rows are left alone. Gives back the same sheet when nothing changes.
 */
export function syncJobPayments(document: ProformaDocument, payments: ProformaPayment[]): ProformaDocument {
  const byKey = new Map(payments.map((payment) => [payment.key, payment]));
  const skipped = new Set(document.skippedPayments ?? []);
  let changed = false;
  const kept = document.deductions.flatMap((row) => {
    if (!row.source) return [row];
    const payment = byKey.get(row.source);
    if (!payment) {
      changed = true;
      return [];
    }
    const amount = paymentAmount(payment, document);
    if (row.amount === amount) return [row];
    changed = true;
    return [{ ...row, amount }];
  });
  const present = new Set(kept.flatMap((row) => (row.source ? [row.source] : [])));
  const added = payments
    .filter((payment) => !present.has(payment.key) && !skipped.has(payment.key))
    .map((payment) => ({ id: newId(), label: paymentRowLabel(payment), amount: paymentAmount(payment, document), source: payment.key }));
  if (!changed && added.length === 0) return document;
  return { ...document, deductions: [...kept, ...added].slice(0, LIMITS.deductions) };
}

/** Takes a recorded payment off the sheet, or puts it back. */
export function setPaymentShown(document: ProformaDocument, payment: ProformaPayment, shown: boolean): ProformaDocument {
  const skipped = new Set(document.skippedPayments ?? []);
  if (shown) skipped.delete(payment.key);
  else skipped.add(payment.key);
  const next: ProformaDocument = {
    ...document,
    deductions: shown ? document.deductions : document.deductions.filter((row) => row.source !== payment.key),
    skippedPayments: [...skipped],
  };
  if (!next.skippedPayments?.length) delete next.skippedPayments;
  if (!shown || next.deductions.some((row) => row.source === payment.key)) return next;
  const row = { id: newId(), label: paymentRowLabel(payment), amount: paymentAmount(payment, document), source: payment.key };
  return { ...next, deductions: [...next.deductions, row].slice(0, LIMITS.deductions) };
}

export type ProformaJobPrefill = {
  jobNumber: string;
  lpoNumber: string;
  quotationNumber: string;
  projectName: string;
  projectDetails: string;
  site: string;
  contactPerson: string;
  /** The quoted items, each with the material it clearly stands for, if any. */
  items: Array<{ item: string; description: string; quantity: number; unitPrice: number; material?: MatchedMaterial | null }>;
};

export function rowsHaveContent(document: ProformaDocument) {
  return document.rows.some((row) => row.product?.trim() || plainText(row.description) || row.quantity.trim() || row.unitPrice.trim() || Object.values(row.extras).some((value) => plainText(value)));
}

/** A phone already on the contact line, or the separate phone field. */
export function contactPhone(contact: string, phone: string): string {
  const typed = plainText(phone).trim();
  if (typed) return typed;
  const match = plainText(contact).match(/(\+?\d[\d\s()-]{4,}\d)\s*$/);
  return match ? match[1].trim() : '';
}

/** "Mr. Asif, 0506032978". A name that already contains a number is left as written. */
export function contactWithPhone(name: string, phone: string): string {
  const person = plainText(name).trim();
  const number = phone.trim();
  if (!number || /\d/.test(person)) return person;
  if (!person) return number;
  return `${person}, ${number}`;
}

/** Quoted items as rows. A matched material fills Product and the unit; the quotation's own words and price stay. */
function jobItemRows(items: ProformaJobPrefill['items'], sheet: Pick<ProformaDocument, 'currency'>): ProformaRow[] {
  return items.slice(0, LIMITS.rows).map((line) => withPriceSource({
    ...emptyProformaRow(),
    description: [line.item, line.description].filter(Boolean).map(escapeHtml).join('<br>').replace(/\n/g, '<br>'),
    quantity: line.quantity > 0 ? String(line.quantity) : '',
    ...(line.material ? { product: line.material.product, unit: line.material.unit, materialId: line.material.id, materialName: line.material.product, ...(line.material.nonStock ? { nonStock: true } : {}) } : {}),
  }, line.unitPrice > 0 ? priceInDocument(line.unitPrice, sheet) : '', line.unitPrice, sheet));
}

/** Puts the job's quoted items in the item table, in place of the rows there. */
export function withJobItems(document: ProformaDocument, items: ProformaJobPrefill['items']): ProformaDocument {
  return items.length ? { ...document, rows: jobItemRows(items, document) } : document;
}

/**
 * Fills the sheet from the chosen job: W.O, LPO, project, quotation number and contact.
 * The quoted items go in when the item table is still empty, or when withItems is set.
 */
export function prefillFromJob(document: ProformaDocument, job: ProformaJobPrefill, withItems = !rowsHaveContent(document)): ProformaDocument {
  const project = [job.projectName, job.projectDetails, job.site].map((part) => part.trim()).filter(Boolean).join('\n');
  let infoRows = document.infoRows;
  if (job.quotationNumber) {
    const index = infoRows.findIndex((row) => /quotation/i.test(plainText(row.label)));
    infoRows = index >= 0
      ? infoRows.map((row, at) => (at === index ? { ...row, value: escapeHtml(job.quotationNumber) } : row))
      : [...infoRows, { id: newId(), label: 'Quotation No', value: escapeHtml(job.quotationNumber) }];
  }
  const next: ProformaDocument = {
    ...document,
    woNumber: escapeHtml(job.jobNumber),
    lpoNumber: job.lpoNumber ? escapeHtml(job.lpoNumber) : document.lpoNumber,
    project: project ? escapeHtml(project).replace(/\n/g, '<br>') : document.project,
    infoRows,
    customer: job.contactPerson
      ? {
          ...document.customer,
          contact: escapeHtml(contactWithPhone(job.contactPerson, contactPhone(document.customer.contact, document.customer.phone))),
          phone: '',
        }
      : document.customer,
  };
  return withItems ? withJobItems(next, job.items) : next;
}

/** The W.O and LPO lines for a list of jobs: "J-101, J-102". */
export function jobReferences(jobs: Array<Pick<ProformaJobPrefill, 'jobNumber' | 'lpoNumber'>>) {
  const unique = (values: string[]) => [...new Set(values.map((value) => value.trim()).filter(Boolean))];
  return {
    woNumber: escapeHtml(unique(jobs.map((job) => job.jobNumber)).join(', ')),
    lpoNumber: escapeHtml(unique(jobs.map((job) => job.lpoNumber)).join(', ')),
  };
}

/**
 * Keeps W.O and LPO in step when a job is added or taken off. A line the user changed by hand stays as written.
 */
export function syncJobReferences(
  document: ProformaDocument,
  before: Array<Pick<ProformaJobPrefill, 'jobNumber' | 'lpoNumber'>>,
  after: Array<Pick<ProformaJobPrefill, 'jobNumber' | 'lpoNumber'>>,
): ProformaDocument {
  const was = jobReferences(before);
  const now = jobReferences(after);
  const same = (value: string, auto: string) => sameRichText(value, auto) || !plainText(value).trim();
  const woNumber = same(document.woNumber, was.woNumber) ? now.woNumber : document.woNumber;
  const lpoNumber = same(document.lpoNumber, was.lpoNumber) && (now.lpoNumber || was.lpoNumber) ? now.lpoNumber : document.lpoNumber;
  if (woNumber === document.woNumber && lpoNumber === document.lpoNumber) return document;
  return { ...document, woNumber, lpoNumber };
}

/** Adds a further job's quoted items under the rows already there. Empty rows give way. */
export function appendJobItems(document: ProformaDocument, items: ProformaJobPrefill['items']): ProformaDocument {
  if (!items.length) return document;
  const kept = document.rows.filter((row) => row.product?.trim() || plainText(row.description) || row.quantity.trim() || row.unitPrice.trim() || Object.values(row.extras).some((value) => plainText(value)));
  return { ...document, rows: [...kept, ...jobItemRows(items, document)].slice(0, LIMITS.rows) };
}

// ---------------------------------------------------------------- older proformas

export type ProformaRecordSource = {
  invoiceDate: string;
  includeVat: boolean;
  notes: string;
  lpoNumber: string | null;
  job: { jobNumber: string } | null;
  customer: { name: string };
  lines: Array<{ item: string; description: string | null; unit: string | null; quantity: number; unitPrice: number; percent: number }>;
  deductions: Array<{ label: string; amount: number }>;
};

function escapeHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** A sheet for a proforma saved before the editor existed, built from its lines. */
export function documentFromProforma(source: ProformaRecordSource): ProformaDocument {
  const usesPercent = source.lines.some((line) => line.percent !== 100);
  const usesUnit = source.lines.some((line) => Boolean(line.unit));
  const kinds: Array<Exclude<ProformaColumnKind, 'custom'>> = ['sl', 'product', 'description'];
  if (usesUnit) kinds.push('unit');
  kinds.push('quantity', 'unitPrice');
  if (usesPercent) kinds.push('percent');
  kinds.push('total');
  const base = emptyProformaDocument({
    date: source.invoiceDate,
    customer: { name: escapeHtml(source.customer.name) },
    lpoNumber: escapeHtml(source.lpoNumber ?? ''),
    woNumber: escapeHtml(source.job?.jobNumber ?? ''),
    includeVat: source.includeVat,
  });
  return {
    ...base,
    columns: kinds.map((kind) => fixedColumn(kind)),
    rows: source.lines.length
      ? source.lines.map((line) => ({
          ...emptyProformaRow(),
          description: [line.item, line.description ?? ''].filter(Boolean).map(escapeHtml).join('<br>').replace(/\n/g, '<br>'),
          unit: line.unit ?? '',
          quantity: String(line.quantity),
          unitPrice: line.unitPrice.toFixed(2),
          percent: String(line.percent),
        }))
      : [emptyProformaRow()],
    deductions: source.deductions.map((row) => ({ id: newId(), label: escapeHtml(row.label), amount: row.amount.toFixed(2) })),
    notes: escapeHtml(source.notes).replace(/\n/g, '<br>'),
  };
}

/** The sheet saved on a proforma, or one built from its lines when it was made in the older form. */
/** The saved sheet, or one built from the saved rows. An invoice made without a sheet gets the invoice title. */
export function proformaSheetOf(source: ProformaRecordSource & { document?: unknown; kind?: string }): ProformaDocument {
  const sheet = readProformaDocument(source.document) ?? documentFromProforma(source);
  return source.kind === 'INVOICE' ? withInvoiceTitle(sheet) : sheet;
}

export function proformaFileName(document: Pick<ProformaDocument, 'fileName' | 'customer' | 'project'>, number: string) {
  if (document.fileName) return document.fileName;
  const parts = [number, plainText(document.customer.name), richLines(document.project)[0] ?? ''].filter(Boolean);
  return parts.join(' ').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150) || 'Proforma';
}
