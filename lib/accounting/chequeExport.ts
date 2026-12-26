import type { jsPDF as JsPdf } from 'jspdf';
import * as XLSX from 'xlsx-js-style';

import { wrapToWidth } from '@/lib/accounting/ledgerExport';
import { formatMoney } from '@/lib/accounting/rules';
import { formatDate } from '@/lib/utils/formatters';

export type ChequeExportRow = {
  /** YYYY-MM-DD */
  issueDate: string;
  type: 'PAYABLE' | 'RECEIVABLE';
  chequeNumber: string;
  party: string;
  invoiceNumber: string;
  bank: string;
  amountFils: number;
  status: string;
};

export type ChequeExportInput = {
  companyName: string;
  /** The filters of the page, in words. */
  typeFilter: string;
  bankFilter: string;
  statusFilter: string;
  /** Day of the download, YYYY-MM-DD */
  date: string;
  /** The cheques shown on the page, in the same order. */
  rows: ChequeExportRow[];
};

const AMOUNT_COL = 6;
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function headingLines(input: ChequeExportInput) {
  return [`Type: ${input.typeFilter}`, `Bank: ${input.bankFilter}`, `Status: ${input.statusFilter}`, `Date: ${formatDate(input.date)}`];
}

/**
 * Columns and rows of the file. The cumulative sum adds up every row above it and its own. Money going out and
 * money coming in are never added together, so a file with both kinds has one sum column for each.
 */
export function chequeTable(input: Pick<ChequeExportInput, 'rows'>) {
  const types = (['PAYABLE', 'RECEIVABLE'] as const).filter((type) => input.rows.some((row) => row.type === type));
  const sums = { PAYABLE: 0, RECEIVABLE: 0 };
  const cumulative = input.rows.map((row) => {
    sums[row.type] += row.amountFils;
    return types.map((type) => sums[type]);
  });
  const sumHeaders = types.length > 1 ? ['Cumulative payable', 'Cumulative receivable'] : ['Cumulative sum'];
  return {
    headers: ['Issue date', 'Type', 'Cheque No', 'Party', 'Invoice No', 'Bank', 'Amount', ...sumHeaders, 'Status'],
    /** Amount and the sums, one list for each row, in fils. */
    money: input.rows.map((row, index) => [row.amountFils, ...cumulative[index]]),
    rows: input.rows.map((row, index) => [
      formatDate(row.issueDate),
      row.type === 'PAYABLE' ? 'Payable' : 'Receivable',
      row.chequeNumber,
      row.party,
      row.invoiceNumber,
      row.bank,
      ...[row.amountFils, ...cumulative[index]].map(formatMoney),
      row.status,
    ]),
  };
}

export function chequeFileName(input: Pick<ChequeExportInput, 'typeFilter' | 'statusFilter' | 'date'>, extension: 'pdf' | 'xlsx') {
  const status = input.statusFilter === 'All' ? '' : ` ${input.statusFilter}`;
  return `Cheques ${input.typeFilter}${status} ${input.date}.${extension}`;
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

export async function buildChequePdf(input: ChequeExportInput): Promise<Blob> {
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

  const { headers, rows } = chequeTable(input);
  const statusCol = headers.length - 1;
  setFont(FONT_SIZE, true);
  const widest = (col: number) => [headers[col], ...rows.map((row) => row[col])]
    .reduce((width, value) => Math.max(width, pdf.getTextWidth(value) + PAD * 2 + 0.5), 0);
  const fixed = headers.map((_, col) => (col < 2 || col >= AMOUNT_COL ? widest(col) : 0));
  const textW = tableW - fixed.reduce((sum, width) => sum + width, 0);
  const shares = [0, 0, 0.16, 0.32, 0.26, 0.26];
  const widths = fixed.map((width, col) => width || textW * shares[col]);
  let y = margin;

  const drawBand = (cells: string[][], header = false) => {
    const pad = header ? PAD * 1.4 : PAD * 0.7;
    const height = Math.max(...cells.map((lines) => lines.length)) * LINE_H + pad * 2;
    if (header) {
      pdf.setFillColor(241, 245, 249);
      pdf.rect(margin, y, tableW, height, 'F');
    }
    pdf.setDrawColor(170);
    pdf.setLineWidth(0.15);
    let x = margin;
    cells.forEach((lines, col) => {
      pdf.rect(x, y, widths[col], height);
      const right = col >= AMOUNT_COL && col < statusCol;
      lines.forEach((line, at) => {
        draw(line, right ? x + widths[col] - PAD : x + PAD, y + pad + LINE_H * (at + 0.76), FONT_SIZE, header, right);
      });
      x += widths[col];
    });
    y += height;
  };
  const drawHeader = () => drawBand(headers.map((header) => [header]), true);
  const nextPage = () => {
    pdf.addPage();
    y = margin;
    drawHeader();
  };
  const linesThatFit = () => Math.floor((bottom - y - PAD * 1.4) / LINE_H);

  pdf.setTextColor(15, 23, 42);
  const heading = (value: string, size: number, bold: boolean) => {
    for (const line of wrap(value, tableW, size, bold)) {
      const step = (size / 72) * 25.4 * 1.35;
      draw(line, margin, y + step * 0.75, size, bold);
      y += step;
    }
  };
  if (input.companyName) heading(input.companyName, 13, true);
  heading('Cheques', 11, true);
  headingLines(input).forEach((line) => heading(line, 9, false));
  y += 2;
  drawHeader();
  const fullPageLines = Math.floor((bottom - margin - (LINE_H + PAD * 2.8) - PAD * 1.4) / LINE_H);

  for (const row of rows) {
    let cells = row.map((value, col) => wrap(value, widths[col] - PAD * 2, FONT_SIZE, false));
    let left = Math.max(...cells.map((lines) => lines.length));
    if (left > linesThatFit() && left <= fullPageLines) nextPage();
    // A cheque for very many invoices can be taller than a page, so it carries on over the next one.
    while (left > 0) {
      if (linesThatFit() < 1) nextPage();
      const take = Math.min(left, linesThatFit());
      drawBand(cells.map((lines) => lines.slice(0, take)));
      cells = cells.map((lines) => lines.slice(take));
      left -= take;
    }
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
const EXCEL_MAX_ROW_PT = 409;
/** Widest a text column gets, in characters. Longer text wraps. */
const EXCEL_MAX_WIDTH = 40;

/** Days since the Excel epoch, so the column sorts and filters as dates. */
function excelDate(value: string) {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  return Date.UTC(year, month - 1, day) / 86_400_000 + 25_569;
}

export function buildChequeExcel(input: ChequeExportInput): Blob {
  const sheet: XLSX.WorkSheet = {};
  const heights: Array<{ hpt: number }> = [];
  const put = (r: number, c: number, value: string | number, style: object) => {
    sheet[XLSX.utils.encode_cell({ r, c })] = { t: typeof value === 'number' ? 'n' : 's', v: value, s: style };
  };
  const { headers, money, rows } = chequeTable(input);
  const isMoney = (c: number) => c >= AMOUNT_COL && c < headers.length - 1;
  const align = (c: number) => (isMoney(c) ? 'right' : 'left');

  const widths = headers.map((header, c) => Math.min(
    EXCEL_MAX_WIDTH,
    rows.reduce((width, row) => Math.max(width, row[c].length + 3), header.length + 3),
  ));

  let r = 0;
  const title = (value: string, bold: boolean, size: number) => {
    put(r, 0, value, { font: { ...FONT, bold, sz: size } });
    r += 1;
  };
  if (input.companyName) title(input.companyName, true, 14);
  title('Cheques', true, 12);
  headingLines(input).forEach((line) => title(line, false, 10));
  r += 1;

  headers.forEach((header, c) => put(r, c, header, {
    font: { ...FONT, bold: true },
    fill: FILL,
    border: BORDER,
    alignment: { horizontal: align(c), vertical: 'center' },
  }));
  heights[r] = { hpt: 18 };
  r += 1;

  input.rows.forEach((row, index) => {
    const values: Array<string | number> = [...rows[index]];
    values[0] = excelDate(row.issueDate);
    money[index].forEach((fils, at) => { values[AMOUNT_COL + at] = fils / 100; });
    values.forEach((value, c) => put(r, c, value, {
      font: FONT,
      border: BORDER,
      alignment: { horizontal: align(c), vertical: 'top', wrapText: typeof value === 'string' },
      ...(c === 0 ? { numFmt: 'dd-mm-yyyy' } : isMoney(c) ? { numFmt: '#,##0.00' } : {}),
    }));
    // Letters differ in width, so count a little less than the column holds.
    const lines = Math.max(...rows[index].map((value, c) => wrapToWidth(value, widths[c] * 0.88, (text) => text.length).length));
    heights[r] = { hpt: Math.min(EXCEL_MAX_ROW_PT, lines * EXCEL_LINE_PT + 3) };
    r += 1;
  });

  sheet['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: r - 1, c: headers.length - 1 } });
  sheet['!cols'] = widths.map((wch) => ({ wch }));
  sheet['!rows'] = heights;

  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Cheques');
  return new Blob([XLSX.write(book, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer], { type: XLSX_MIME });
}
