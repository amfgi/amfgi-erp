/**
 * The proforma A4 sheet, kept as JSON on SalesInvoice.document (same idea as SalesQuery.quotationDocument).
 * Money on the sheet is worked out in fils with the same helpers the server posts with, so the sheet and
 * the saved totals agree. The server rebuilds SalesInvoiceLine and SalesInvoiceDeduction rows from it.
 */
import { DEFAULT_TRN, looseHtml, moneyWordsUnderThousand, plainText, sanitizeRichText, type RichText } from '@/lib/sales/quotationDocument';
import { amountDueFils, lineTotalFils, proformaVatFils } from '@/lib/sales/invoicePosting';

export type ProformaColumnKind = 'sl' | 'description' | 'unit' | 'quantity' | 'unitPrice' | 'percent' | 'total' | 'custom';

export type ProformaColumn = { id: string; kind: ProformaColumnKind; name: string };

export type ProformaRow = {
  id: string;
  description: RichText;
  unit: string;
  quantity: string;
  unitPrice: string;
  percent: string;
  extras: Record<string, RichText>;
  /** Row background, such as #dbeafe. Empty for none. */
  shade?: string;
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

export type ProformaSection = { id: string; type: 'blank'; name: RichText; body: RichText; gapMm?: number };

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
  fileName?: string;
};

export const PROFORMA_TITLE = 'PROFORMA INVOICE';
export const INVOICE_TITLE = 'INVOICE';

/**
 * The sheet a proforma becomes when it turns into an invoice: same layout and rows,
 * the invoice title (unless the user wrote their own) and the invoice date.
 */
export function invoiceSheetFrom(document: ProformaDocument, invoiceDate: string): ProformaDocument {
  const title = plainText(document.title).trim().toUpperCase() === PROFORMA_TITLE || !plainText(document.title).trim() ? INVOICE_TITLE : document.title;
  return { ...document, title, date: invoiceDate };
}
export const UNIT_SUGGESTIONS = ['NOS', 'SQM', 'LM', 'LS', 'SET', 'KG', 'M3', 'PCS'];
export const ROW_SHADES = ['#dbeafe', '#dcfce7', '#fef9c3', '#fde2e2', '#ede9fe', '#e5e7eb'];

const FIXED_COLUMNS: Record<Exclude<ProformaColumnKind, 'custom'>, string> = {
  sl: 'SL. NO',
  description: 'ITEM DESCRIPTION',
  unit: 'UNIT',
  quantity: 'QUANTITY',
  unitPrice: 'UNIT PRICE (AED)',
  percent: 'PERCENTAGE',
  total: 'TOTAL VALUE (AED)',
};

/** Columns that hold the money. They can move but never leave the table. */
export const REQUIRED_COLUMNS: ProformaColumnKind[] = ['description', 'quantity', 'unitPrice', 'total'];
/** Columns the user can add back after removing them. */
export const OPTIONAL_COLUMNS: Array<Exclude<ProformaColumnKind, 'custom' | 'description' | 'quantity' | 'unitPrice' | 'total'>> = ['sl', 'unit', 'percent'];

const DEFAULT_WIDTH: Record<ProformaColumnKind, number> = {
  sl: 7,
  description: 37,
  unit: 8,
  quantity: 10,
  unitPrice: 13,
  percent: 10,
  total: 15,
  custom: 12,
};

const LIMITS = { rows: 300, columns: 12, custom: 4, deductions: 50, infoRows: 20, sections: 20, number: 30 };

function newId() {
  return typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `id-${Math.random().toString(36).slice(2)}`;
}

export function fixedColumn(kind: Exclude<ProformaColumnKind, 'custom'>): ProformaColumn {
  return { id: kind, kind, name: FIXED_COLUMNS[kind] };
}

export function customColumn(name = 'COLUMN'): ProformaColumn {
  return { id: newId(), kind: 'custom', name };
}

export function emptyProformaRow(): ProformaRow {
  return { id: newId(), description: '', unit: '', quantity: '', unitPrice: '', percent: '100', extras: {} };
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
    columns: (['sl', 'description', 'unit', 'quantity', 'unitPrice', 'total'] as const).map(fixedColumn),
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

/** Column widths in percent of the table, summing to 100. */
export function proformaColumnWidths(document: Pick<ProformaDocument, 'columns' | 'widths'>) {
  const stored = document.widths ?? {};
  const values = document.columns.map((column) => {
    const number = Number(stored[column.id]);
    return Number.isFinite(number) && number >= 4 ? number : DEFAULT_WIDTH[column.kind];
  });
  const sum = values.reduce((total, value) => total + value, 0) || 1;
  return Object.fromEntries(document.columns.map((column, index) => [column.id, (values[index] / sum) * 100]));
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

/** A row is priced when it has a quantity and a unit price above zero. Others are text rows (headings, notes). */
export function rowMoney(row: ProformaRow, usePercent: boolean): RowMoney | null {
  const rawQuantity = readNumber(row.quantity);
  const rawPrice = readNumber(row.unitPrice);
  if (rawQuantity == null || rawPrice == null || rawQuantity <= 0 || rawPrice <= 0) return null;
  const quantity = Math.round(rawQuantity * 1000) / 1000;
  const unitPriceFils = Math.round(rawPrice * 100);
  const rawPercent = usePercent ? readNumber(row.percent) : 100;
  const percent = rawPercent == null ? 100 : Math.round(rawPercent * 1000) / 1000;
  if (quantity <= 0 || unitPriceFils <= 0 || percent <= 0) return null;
  const totalFils = lineTotalFils(quantity, unitPriceFils, percent);
  return totalFils > 0 ? { quantity, unitPriceFils, percent, totalFils } : null;
}

export function deductionFils(row: ProformaDeductionRow): number {
  const amount = readNumber(row.amount);
  if (amount == null || amount <= 0) return 0;
  return Math.round(amount * 100);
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
  const subtotalFils = document.rows.reduce((sum, row) => sum + (rowMoney(row, usePercent)?.totalFils ?? 0), 0);
  const vat = subtotalFils > 0 ? proformaVatFils(subtotalFils, document.includeVat, vatHundredths ?? undefined) : 0;
  const grossFils = subtotalFils + vat;
  const deductions = document.deductions.reduce((sum, row) => sum + deductionFils(row), 0);
  return { subtotalFils, vatFils: vat, grossFils, deductionFils: deductions, grandFils: amountDueFils(grossFils, deductions) };
}

export function filsText(fils: number) {
  return (fils / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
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

/** "SIX THOUSAND FIVE HUNDRED TEN ONLY", or with fils "… AND ONE FILS ONLY". Empty for zero. */
export function filsInWords(fils: number) {
  if (!Number.isInteger(fils) || fils <= 0) return '';
  const dirhams = Math.floor(fils / 100);
  const rest = fils % 100;
  const main = dirhams > 0 ? wholeWords(dirhams).toUpperCase() : '';
  const small = rest > 0 ? `${wholeWords(rest).toUpperCase()} FILS` : '';
  return `${[main, small].filter(Boolean).join(' AND ')} ONLY`;
}

/** "AED6510.00" with no thousands separator, as the sample note writes it. */
export function noteAmount(grandFils: number) {
  return (grandFils / 100).toFixed(2);
}

export function defaultNote(grandFils: number) {
  if (grandFils <= 0) return '';
  return `Please release the payment Amount AED${noteAmount(grandFils)}/- (${filsInWords(grandFils)}) as per the LPO payment terms.`;
}

/** Keeps the in-words line and the note in step with the grand total until the user writes their own. */
export function syncProformaWords(document: ProformaDocument, vatHundredths: number | null | undefined): ProformaDocument {
  const { grandFils } = proformaTotals(document, vatHundredths);
  const amountWords = document.amountWordsCustomized ? document.amountWords : filsInWords(grandFils);
  const note = document.noteCustomized ? document.note : defaultNote(grandFils);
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
};

/** Priced rows become invoice lines. The first line of the description is the item, the rest its description. */
export function linesFromDocument(document: ProformaDocument): ProformaLineFromSheet[] {
  const usePercent = hasColumn(document, 'percent');
  const useUnit = hasColumn(document, 'unit');
  const lines: ProformaLineFromSheet[] = [];
  document.rows.forEach((row, index) => {
    const money = rowMoney(row, usePercent);
    if (!money) return;
    const [first = '', ...rest] = richLines(row.description);
    const item = (first || `Item ${index + 1}`).slice(0, 200);
    const description = rest.join('\n').slice(0, 2000);
    lines.push({
      item,
      description: description || null,
      quantity: money.quantity,
      unitPrice: money.unitPriceFils / 100,
      unit: useUnit ? row.unit.trim().slice(0, 20) || null : null,
      percent: money.percent,
    });
  });
  return lines;
}

/** Deduction rows with an amount. A row without a label is called "Payment received". */
export function deductionsFromDocument(document: ProformaDocument) {
  return document.deductions.flatMap((row) => {
    const fils = deductionFils(row);
    if (fils <= 0) return [];
    return [{ label: plainText(row.label).slice(0, 300) || 'Payment received', amount: fils / 100 }];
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

function cleanColumns(value: unknown): ProformaColumn[] {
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
    columns.push({ id: kind, kind, name: plainText(String(record.name ?? '')).slice(0, 60) || FIXED_COLUMNS[kind] });
  }
  for (const kind of REQUIRED_COLUMNS) {
    if (!seen.has(kind)) {
      const column = fixedColumn(kind as Exclude<ProformaColumnKind, 'custom'>);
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
    return [{
      id: cleanId(record.id),
      description: text(record.description),
      unit: shortText(record.unit, 20),
      quantity: shortText(record.quantity, LIMITS.number),
      unitPrice: shortText(record.unitPrice, LIMITS.number),
      percent: shortText(record.percent, LIMITS.number) || '100',
      extras: Object.fromEntries(customIds.map((id) => [id, text(extrasIn[id], 20_000)])),
      ...(shade ? { shade } : {}),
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
  const columns = cleanColumns(record.columns);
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
      return { id: cleanId(row.id), type: 'blank' as const, name: text(row.name, 5000), body: text(row.body), ...(gapMm != null ? { gapMm } : {}) };
    }),
  };
  const widths = cleanWidths(record.widths, columns);
  const rowHeights = cleanRowHeights(record.rowHeights, ['header', ...document.rows.map((row) => row.id)]);
  if (rowHeights) document.rowHeights = rowHeights;
  if (record.showNote === false) document.showNote = false;
  if (widths) document.widths = widths;
  if (record.amountWordsCustomized === true) document.amountWordsCustomized = true;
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

/** A payment already recorded for the job, as the sheet needs it. */
export type ProformaPayment = { key: string; date: string; amountFils: number };

export function dayText(ymd: string) {
  const [year, month, day] = ymd.split('-');
  return year && month && day ? `${day}-${month}-${year}` : ymd;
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
    const amount = (payment.amountFils / 100).toFixed(2);
    if (row.amount === amount) return [row];
    changed = true;
    return [{ ...row, amount }];
  });
  const present = new Set(kept.flatMap((row) => (row.source ? [row.source] : [])));
  const added = payments
    .filter((payment) => !present.has(payment.key) && !skipped.has(payment.key))
    .map((payment) => ({ id: newId(), label: paymentRowLabel(payment), amount: (payment.amountFils / 100).toFixed(2), source: payment.key }));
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
  const row = { id: newId(), label: paymentRowLabel(payment), amount: (payment.amountFils / 100).toFixed(2), source: payment.key };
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
  items: Array<{ item: string; description: string; quantity: number; unitPrice: number }>;
};

export function rowsHaveContent(document: ProformaDocument) {
  return document.rows.some((row) => plainText(row.description) || row.quantity.trim() || row.unitPrice.trim() || Object.values(row.extras).some((value) => plainText(value)));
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

function jobItemRows(items: ProformaJobPrefill['items']): ProformaRow[] {
  return items.slice(0, LIMITS.rows).map((line) => ({
    ...emptyProformaRow(),
    description: [line.item, line.description].filter(Boolean).map(escapeHtml).join('<br>').replace(/\n/g, '<br>'),
    quantity: line.quantity > 0 ? String(line.quantity) : '',
    unitPrice: line.unitPrice > 0 ? line.unitPrice.toFixed(2) : '',
  }));
}

/** Puts the job's quoted items in the item table, in place of the rows there. */
export function withJobItems(document: ProformaDocument, items: ProformaJobPrefill['items']): ProformaDocument {
  return items.length ? { ...document, rows: jobItemRows(items) } : document;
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
  const kinds: Array<Exclude<ProformaColumnKind, 'custom'>> = ['sl', 'description'];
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
    columns: kinds.map(fixedColumn),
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
  const saved = readProformaDocument(source.document);
  if (saved) return saved;
  const built = documentFromProforma(source);
  return source.kind === 'INVOICE' ? { ...built, title: INVOICE_TITLE } : built;
}

export function proformaFileName(document: Pick<ProformaDocument, 'fileName' | 'customer' | 'project'>, number: string) {
  if (document.fileName) return document.fileName;
  const parts = [number, plainText(document.customer.name), richLines(document.project)[0] ?? ''].filter(Boolean);
  return parts.join(' ').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150) || 'Proforma';
}
