import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { jsPDF as JsPdf } from 'jspdf';
import * as XLSX from 'xlsx-js-style';

import { wrapToWidth } from '@/lib/accounting/ledgerExport';
import type { BatchStocklist } from '@/lib/stock/batchStocklist';
import { formatDate } from '@/lib/utils/formatters';

export type BatchStocklistExportInput = {
  companyName: string;
  currencyCode: string;
  /** The filters of the page, in words. */
  warehouseFilter: string;
  search: string;
  /** Day of the download, YYYY-MM-DD */
  date: string;
  stock: BatchStocklist;
  /** False leaves out the price and value columns and the totals, which are all values. */
  showCost?: boolean;
};

/** One line of the file. A total line has no batch. */
export type BatchStocklistLine =
  | { kind: 'batch'; warehouse: string; item: string; batch: string; supplier: string; received: string | null; quantity: number; unit: string; price: number; value: number; average: number | null }
  | { kind: 'total'; label: string; value: number };

const QTY_COL = 5;
const VALUE_COL = 8;
/** The price and value columns start here. */
const COST_COL = 7;
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const quantityText = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 3 });
const priceText = (value: number) => value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const moneyText = (value: number) => value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function headersOf(currencyCode: string, showCost: boolean) {
  const headers = ['Warehouse', 'Item', 'Batch', 'Supplier', 'Received', 'In stock', 'Unit', `Price (${currencyCode})`, `Value (${currencyCode})`, `Avg. Value (${currencyCode})`];
  return showCost ? headers : headers.slice(0, COST_COL);
}

function headingLines(input: BatchStocklistExportInput) {
  return [
    `Stock on ${formatDate(input.date)}`,
    `Warehouse: ${input.warehouseFilter}`,
    ...(input.search ? [`Item search: ${input.search}`] : []),
  ];
}

export function batchStocklistLines(stock: BatchStocklist, showCost = true): BatchStocklistLine[] {
  const lines: BatchStocklistLine[] = [
    ...stock.warehouses.flatMap((warehouse): BatchStocklistLine[] => [
      ...warehouse.items.flatMap((item) =>
        item.rows.map((row, index): BatchStocklistLine => ({
          kind: 'batch',
          warehouse: warehouse.name,
          item: item.materialName,
          batch: row.source,
          supplier: row.supplierName ?? '',
          received: row.receivedDate,
          quantity: row.quantity,
          unit: item.unit,
          price: row.unitCost,
          value: row.value,
          // Once for each item, on its first batch, as on the page.
          average: index === 0 ? item.averageCost : null,
        })),
      ),
      { kind: 'total', label: `${warehouse.name} total`, value: warehouse.value },
    ]),
    { kind: 'total', label: 'Grand total', value: stock.value },
  ];
  return showCost ? lines : lines.filter((line) => line.kind === 'batch');
}

function textCells(line: BatchStocklistLine, showCost: boolean): string[] {
  if (line.kind === 'total') return [line.label, '', '', '', '', '', '', '', moneyText(line.value), ''];
  const stockCells = [
    line.warehouse,
    line.item,
    line.batch,
    line.supplier,
    line.received ? formatDate(line.received) : '',
    quantityText(line.quantity),
    line.unit,
  ];
  if (!showCost) return stockCells;
  return [
    ...stockCells,
    priceText(line.price),
    moneyText(line.value),
    line.average == null ? '' : priceText(line.average),
  ];
}

const isRight = (col: number) => col === QTY_COL || col > QTY_COL + 1;

/** Lets the browser paint, so the loader keeps moving while a long list is built. */
function breathe() {
  return new Promise<void>((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

// ---- PDF ----

const FONT_SIZE = 8;
const LINE_H = 3.6;
const PAD = 1.4;
const PX_PER_MM = 12;

/** The letters the built-in PDF fonts can draw. Arabic, Bangla and others are drawn as a picture instead. */
function isPlainText(value: string) {
  return /^[\x20-\x7E\u00A0-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026\u20AC]*$/.test(value);
}

function pictureFont(size: number, bold: boolean) {
  return `${bold ? 'bold ' : ''}${(size / 72) * 25.4 * PX_PER_MM}px Arial, "Segoe UI", "Nirmala UI", "Noto Sans", sans-serif`;
}

export async function buildBatchStocklistPdf(input: BatchStocklistExportInput): Promise<Blob> {
  const [{ jsPDF }, { LEDGER_BOLD_FONT }] = await Promise.all([import('jspdf'), import('@/lib/accounting/ledgerPdfFont')]);
  const pdf: JsPdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
  pdf.addFileToVFS('LedgerSans-Bold.ttf', LEDGER_BOLD_FONT);
  pdf.addFont('LedgerSans-Bold.ttf', 'LedgerSans', 'bold');
  const margin = 8;
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const bottom = pageHeight - margin - 5;
  const tableW = pageWidth - margin * 2;
  const probe = document.createElement('canvas').getContext('2d');

  const setFont = (size: number, bold: boolean) => {
    if (bold) pdf.setFont('LedgerSans', 'bold');
    else pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(size);
  };
  const widthOf = (value: string, size: number, bold: boolean) => {
    if (isPlainText(value) || !probe) return pdf.getTextWidth(value);
    probe.font = pictureFont(size, bold);
    return probe.measureText(value).width / PX_PER_MM;
  };
  const wrap = (value: string, width: number, size: number, bold: boolean) => {
    setFont(size, bold);
    return wrapToWidth(value, width, (text) => widthOf(text, size, bold));
  };
  /** Draws one line. y is the baseline. */
  const draw = (value: string, x: number, y: number, size: number, bold: boolean, right = false) => {
    if (!value) return;
    if (isPlainText(value) || !probe) {
      setFont(size, bold);
      pdf.text(value, x, y, { align: right ? 'right' : 'left' });
      return;
    }
    const height = (size / 72) * 25.4 * 1.5;
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(widthOf(value, size, bold) * PX_PER_MM) + 4;
    canvas.height = Math.ceil(height * PX_PER_MM);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not build the PDF');
    context.font = pictureFont(size, bold);
    context.fillStyle = '#0f172a';
    context.fillText(value, 0, canvas.height * 0.72);
    const drawnW = canvas.width / PX_PER_MM;
    pdf.addImage(canvas.toDataURL('image/png'), 'PNG', right ? x - drawnW : x, y - height * 0.72, drawnW, height);
  };

  const showCost = input.showCost ?? true;
  const headers = headersOf(input.currencyCode, showCost);
  const lines = batchStocklistLines(input.stock, showCost);
  const rows = lines.map((line) => textCells(line, showCost));
  setFont(FONT_SIZE, true);
  const fixed = headers.map((header, col) =>
    col < 4 ? 0 : rows.reduce((width, row) => Math.max(width, widthOf(row[col], FONT_SIZE, true) + PAD * 2 + 0.5), pdf.getTextWidth(header) + PAD * 2 + 0.5),
  );
  const textW = tableW - fixed.reduce((sum, width) => sum + width, 0);
  const shares = [0.2, 0.35, 0.22, 0.23];
  const widths = fixed.map((width, col) => width || textW * shares[col]);
  const labelW = widths.slice(0, VALUE_COL).reduce((sum, width) => sum + width, 0);
  let y = margin;

  const drawBand = (cells: string[][], bold = false) => {
    const pad = bold ? PAD * 1.4 : PAD * 0.7;
    const height = Math.max(...cells.map((cell) => cell.length)) * LINE_H + pad * 2;
    if (bold) {
      pdf.setFillColor(241, 245, 249);
      pdf.rect(margin, y, tableW, height, 'F');
    }
    pdf.setDrawColor(170);
    pdf.setLineWidth(0.15);
    // A total has three cells: its name up to the value column, the amount, and an empty one.
    const spans = cells.length === 3 ? [labelW, ...widths.slice(VALUE_COL)] : widths;
    let x = margin;
    cells.forEach((cell, col) => {
      pdf.rect(x, y, spans[col], height);
      const right = cells.length === 3 ? col === 1 : isRight(col);
      cell.forEach((text, at) => {
        draw(text, right ? x + spans[col] - PAD : x + PAD, y + pad + LINE_H * (at + 0.76), FONT_SIZE, bold, right);
      });
      x += spans[col];
    });
    y += height;
  };
  const drawHeader = () => drawBand(headers.map((header) => [header]), true);
  const nextPage = () => {
    pdf.addPage();
    y = margin;
    drawHeader();
  };
  const linesThatFit = () => Math.floor((bottom - y - PAD * 2.8) / LINE_H);

  pdf.setTextColor(15, 23, 42);
  const heading = (value: string, size: number, bold: boolean) => {
    for (const text of wrap(value, tableW, size, bold)) {
      const step = (size / 72) * 25.4 * 1.35;
      draw(text, margin, y + step * 0.75, size, bold);
      y += step;
    }
  };
  if (input.companyName) heading(input.companyName, 13, true);
  heading('Batchwise stocklist', 11, true);
  headingLines(input).forEach((line) => heading(line, 9, false));
  y += 2;
  drawHeader();

  for (let index = 0; index < lines.length; index += 1) {
    if (index > 0 && index % 100 === 0) await breathe();
    const total = lines[index].kind === 'total';
    const row = rows[index];
    const cells = total
      ? [wrap(row[0], labelW - PAD * 2, FONT_SIZE, true), [row[VALUE_COL]], ['']]
      : row.map((value, col) => wrap(value, widths[col] - PAD * 2, FONT_SIZE, false));
    // Names have at most 100 letters, so a row always fits on a page.
    if (Math.max(...cells.map((cell) => cell.length)) > linesThatFit()) nextPage();
    drawBand(cells, total);
  }

  const pages = pdf.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) {
    pdf.setPage(page);
    draw(`Page ${page} of ${pages}`, pageWidth - margin, pageHeight - margin + 1, 7, false, true);
  }
  return pdf.output('blob');
}

// ---- Excel ----

const FONT = { name: 'Calibri', sz: 10, color: { rgb: '0F172A' } };
const edge = { style: 'thin', color: { rgb: 'A0A0A0' } };
const BORDER = { top: edge, bottom: edge, left: edge, right: edge };
const FILL = { patternType: 'solid', fgColor: { rgb: 'F1F5F9' } };
const EXCEL_LINE_PT = 13.5;
/** Widest a text column gets, in characters. Longer text wraps. */
const EXCEL_MAX_WIDTH = 40;

/** Days since the Excel epoch, so the column sorts and filters as dates. Takes the day that the page shows. */
function excelDate(value: string) {
  const [day, month, year] = formatDate(value).split('-').map(Number);
  return Date.UTC(year, month - 1, day) / 86_400_000 + 25_569;
}

export function buildBatchStocklistExcel(input: BatchStocklistExportInput): Blob {
  const sheet: XLSX.WorkSheet = {};
  const heights: Array<{ hpt: number }> = [];
  const merges: XLSX.Range[] = [];
  const put = (r: number, c: number, value: string | number, style: object) => {
    sheet[XLSX.utils.encode_cell({ r, c })] = { t: typeof value === 'number' ? 'n' : 's', v: value, s: style };
  };
  const showCost = input.showCost ?? true;
  const headers = headersOf(input.currencyCode, showCost);
  const lastCol = headers.length - 1;
  const lines = batchStocklistLines(input.stock, showCost);
  const rows = lines.map((line) => textCells(line, showCost));
  const align = (c: number) => (isRight(c) ? 'right' : 'left');
  const formats: Record<number, string> = { 4: 'dd-mm-yyyy', 5: '#,##0.###', 7: '#,##0.00##', 8: '#,##0.00', 9: '#,##0.00##' };
  const widths = headers.map((header, c) => Math.min(
    EXCEL_MAX_WIDTH,
    rows.reduce((width, row, index) => (lines[index].kind === 'total' && c === 0 ? width : Math.max(width, row[c].length + 3)), header.length + 3),
  ));

  let r = 0;
  const title = (value: string, bold: boolean, size: number) => {
    put(r, 0, value, { font: { ...FONT, bold, sz: size } });
    r += 1;
  };
  if (input.companyName) title(input.companyName, true, 14);
  title('Batchwise stocklist', true, 12);
  headingLines(input).forEach((line) => title(line, false, 10));
  r += 1;

  const headerRow = r;
  headers.forEach((header, c) => put(r, c, header, {
    font: { ...FONT, bold: true },
    fill: FILL,
    border: BORDER,
    alignment: { horizontal: align(c), vertical: 'center' },
  }));
  heights[r] = { hpt: 18 };
  r += 1;

  lines.forEach((line, index) => {
    if (line.kind === 'total') {
      const style = { font: { ...FONT, bold: true }, fill: FILL, border: BORDER };
      headers.forEach((_, c) => put(r, c, c === 0 ? line.label : c === VALUE_COL ? line.value : '', {
        ...style,
        alignment: { horizontal: align(c), vertical: 'center' },
        ...(c === VALUE_COL ? { numFmt: formats[VALUE_COL] } : {}),
      }));
      merges.push({ s: { r, c: 0 }, e: { r, c: VALUE_COL - 1 } });
      heights[r] = { hpt: 18 };
    } else {
      const values: Array<string | number> = [
        line.warehouse, line.item, line.batch, line.supplier, line.received ? excelDate(line.received) : '',
        line.quantity, line.unit, ...(showCost ? [line.price, line.value, line.average ?? ''] : []),
      ];
      values.forEach((value, c) => put(r, c, value, {
        font: FONT,
        border: BORDER,
        alignment: { horizontal: align(c), vertical: 'top', wrapText: typeof value === 'string' },
        // Excel would show a whole number as "2." with the other format.
        ...(formats[c] ? { numFmt: c === QTY_COL && Number.isInteger(value) ? '#,##0' : formats[c] } : {}),
      }));
      // Letters differ in width, so count a little less than the column holds.
      const tallest = Math.max(...rows[index].map((value, c) => wrapToWidth(value, widths[c] * 0.88, (text) => text.length).length));
      heights[r] = { hpt: tallest * EXCEL_LINE_PT + 3 };
    }
    r += 1;
  });

  sheet['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: r - 1, c: lastCol } });
  sheet['!merges'] = merges;
  sheet['!cols'] = widths.map((wch) => ({ wch }));
  sheet['!rows'] = heights;

  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Batchwise stocklist');
  const files = unzipSync(new Uint8Array(XLSX.write(book, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer));
  // The library has no setting for a frozen header, so it goes in the sheet file.
  const sheetFile = 'xl/worksheets/sheet1.xml';
  const pane = `<pane ySplit="${headerRow + 1}" topLeftCell="A${headerRow + 2}" activePane="bottomLeft" state="frozen"/>`;
  files[sheetFile] = strToU8(strFromU8(files[sheetFile]).replace(/<sheetView\b([^>]*)\/>/, `<sheetView$1>${pane}</sheetView>`));
  const bytes = zipSync(files);
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return new Blob([copy], { type: XLSX_MIME });
}
