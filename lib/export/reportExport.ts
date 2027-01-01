import type { jsPDF as JsPdf } from 'jspdf';
import * as XLSX from 'xlsx-js-style';

import { wrapToWidth } from '@/lib/accounting/ledgerExport';
import { formatQuantity } from '@/lib/materials/materialProfile';
import { formatDate, formatDateTime } from '@/lib/utils/formatters';

export type ReportKind = 'pdf' | 'xlsx';
type ColumnKind = 'text' | 'date' | 'quantity' | 'money' | 'percent';
export type ReportColumn = { header: string; kind: ColumnKind };
/** Dates are YYYY-MM-DD. Text in a number column is written as it is. */
export type ReportValue = string | number | null;
export type ReportCell = ReportValue | { value: ReportValue; tone: 'good' | 'bad' };
export type ReportTable = {
  title?: string;
  columns: ReportColumn[];
  rows: ReportCell[][];
  /** Total rows, in bold. */
  footer?: ReportCell[][];
  /** Shown when there are no rows. */
  empty?: string;
  note?: string;
  /** A short table, such as a name and a value, that does not fill the page of the PDF. */
  narrow?: boolean;
};
/** A report of one or more tables under each other. */
export type Report = {
  companyName: string;
  title: string;
  /** Lines under the title, such as the job and the dates. */
  lines: string[];
  tables: ReportTable[];
  /** Without the extension. */
  fileName: string;
};

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const TONE = { good: '047857', bad: 'E11D48' };

function valueOf(cell: ReportCell | undefined): ReportValue {
  return cell !== null && typeof cell === 'object' ? cell.value : cell ?? null;
}

function toneOf(cell: ReportCell | undefined) {
  return cell !== null && typeof cell === 'object' ? cell.tone : null;
}

function rounded(value: number, kind: ColumnKind) {
  const unit = kind === 'money' ? 100 : kind === 'percent' ? 10 : 1000;
  // Adding 0 turns -0 into 0.
  return Math.round((value + Number.EPSILON) * unit) / unit + 0;
}

export function reportText(cell: ReportCell | undefined, kind: ColumnKind): string {
  const value = valueOf(cell);
  if (value === null) return '';
  if (typeof value === 'string') return kind === 'date' ? formatDate(value) || value : value;
  const number = rounded(value, kind);
  if (kind === 'money') return number.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (kind === 'percent') return `${number.toFixed(1)}%`;
  return formatQuantity(number);
}

const isNumeric = (kind: ColumnKind) => kind === 'quantity' || kind === 'money' || kind === 'percent';

export function reportFileName(report: Pick<Report, 'fileName'>, kind: ReportKind) {
  const name = report.fileName.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150).trim() || 'Report';
  return `${name}.${kind}`;
}

/**
 * Widths of the columns. Number and date columns keep what they need. Text columns share the rest, and one that
 * needs less than its share leaves the rest to the others.
 */
export function fitColumns(needed: number[], text: boolean[], total: number): number[] {
  const widths = [...needed];
  const sum = () => widths.reduce((all, width) => all + width, 0);
  const texts = needed.flatMap((_, index) => (text[index] ? [index] : []));
  if (sum() <= total || texts.length === 0) {
    if (sum() > total) return widths.map((width) => (width * total) / sum());
    // A table with a text column fills the page.
    const extra = total - sum();
    const textNeed = texts.reduce((all, index) => all + needed[index], 0);
    if (textNeed > 0) for (const index of texts) widths[index] += (extra * needed[index]) / textNeed;
    return widths;
  }
  let left = total - needed.reduce((all, width, index) => all + (text[index] ? 0 : width), 0);
  // Never less than this, or the text can't be read.
  left = Math.max(left, texts.length * 14);
  const order = [...texts].sort((a, b) => needed[a] - needed[b]);
  order.forEach((index, at) => {
    widths[index] = Math.min(needed[index], left / (order.length - at));
    left -= widths[index];
  });
  const scale = Math.min(1, total / sum());
  return widths.map((width) => width * scale);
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

export async function buildReportPdf(report: Report): Promise<Blob> {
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
  let y = margin;

  const setFont = (size: number, bold: boolean) => {
    if (bold) pdf.setFont('LedgerSans', 'bold');
    else pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(size);
  };
  const widthOf = (value: string, size: number, bold: boolean) => {
    if (isPlainText(value) || !probe) {
      setFont(size, bold);
      return pdf.getTextWidth(value);
    }
    probe.font = pictureFont(size, bold);
    return probe.measureText(value).width / PX_PER_MM;
  };
  const wrap = (value: string, width: number, size: number, bold: boolean) => wrapToWidth(value, width, (text) => widthOf(text, size, bold));
  /** Draws one line. y is the baseline. */
  const draw = (value: string, x: number, baseline: number, size: number, bold: boolean, right = false, color = '0F172A') => {
    if (!value) return;
    if (isPlainText(value) || !probe) {
      setFont(size, bold);
      pdf.setTextColor(`#${color}`);
      pdf.text(value, x, baseline, { align: right ? 'right' : 'left' });
      return;
    }
    const height = (size / 72) * 25.4 * 1.5;
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(widthOf(value, size, bold) * PX_PER_MM) + 4;
    canvas.height = Math.ceil(height * PX_PER_MM);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not build the PDF');
    context.font = pictureFont(size, bold);
    context.fillStyle = `#${color}`;
    context.fillText(value, 0, canvas.height * 0.72);
    const drawnW = canvas.width / PX_PER_MM;
    pdf.addImage(canvas.toDataURL('image/png'), 'PNG', right ? x - drawnW : x, baseline - height * 0.72, drawnW, height);
  };
  const paragraph = (value: string, size: number, bold: boolean) => {
    for (const line of wrap(value, tableW, size, bold)) {
      const step = (size / 72) * 25.4 * 1.35;
      if (y + step > bottom) {
        pdf.addPage();
        y = margin;
      }
      draw(line, margin, y + step * 0.75, size, bold);
      y += step;
    }
  };

  const drawTable = async ({ title, columns, rows, footer = [], empty, note, narrow }: ReportTable) => {
    if (y + 26 > bottom) {
      pdf.addPage();
      y = margin;
    }
    if (title) {
      paragraph(title, 10, true);
      y += 1;
    }
    if (rows.length === 0) {
      paragraph(empty ?? 'Nothing to show.', 9, false);
      y += 4;
      return;
    }
    const numeric = columns.map((column) => isNumeric(column.kind));
    const needed = columns.map((column, col) => {
      const texts = [
        ...rows.map((row) => widthOf(reportText(row[col], column.kind), FONT_SIZE, false)),
        ...footer.map((row) => widthOf(reportText(row[col], column.kind), FONT_SIZE, true)),
        // A heading of more words may go on more lines.
        ...column.header.split(' ').map((word) => widthOf(word, FONT_SIZE, true)),
      ];
      return texts.reduce((width, value) => Math.max(width, value), 8) + PAD * 2 + 0.5;
    });
    const widths = fitColumns(needed, columns.map((column) => column.kind === 'text'), narrow ? tableW * 0.4 : tableW);
    const bandW = widths.reduce((sum, width) => sum + width, 0);

    const drawBand = (cells: string[][], style: { bold?: boolean; fill?: boolean; colors?: Array<string | undefined> } = {}) => {
      const pad = style.fill ? PAD : PAD * 0.7;
      const height = Math.max(...cells.map((lines) => lines.length)) * LINE_H + pad * 2;
      if (style.fill) {
        pdf.setFillColor(241, 245, 249);
        pdf.rect(margin, y, bandW, height, 'F');
      }
      pdf.setDrawColor(170);
      pdf.setLineWidth(0.15);
      let x = margin;
      cells.forEach((lines, col) => {
        pdf.rect(x, y, widths[col], height);
        lines.forEach((line, at) => {
          draw(line, numeric[col] ? x + widths[col] - PAD : x + PAD, y + pad + LINE_H * (at + 0.76), FONT_SIZE, style.bold ?? false, numeric[col], style.colors?.[col]);
        });
        x += widths[col];
      });
      y += height;
    };
    const headerCells = columns.map((column, col) => wrap(column.header, widths[col] - PAD * 2, FONT_SIZE, true));
    const headerH = Math.max(...headerCells.map((lines) => lines.length)) * LINE_H + PAD * 2;
    const drawHeader = () => drawBand(headerCells, { bold: true, fill: true });
    const nextPage = () => {
      pdf.addPage();
      y = margin;
      drawHeader();
    };
    const linesThatFit = () => Math.floor((bottom - y - PAD * 2) / LINE_H);
    const fullPageLines = Math.floor((bottom - margin - headerH - PAD * 2) / LINE_H);
    const drawRow = (row: ReportCell[], total: boolean) => {
      let cells = columns.map((column, col) => wrap(reportText(row[col], column.kind), widths[col] - PAD * 2, FONT_SIZE, total));
      const colors = columns.map((_, col) => {
        const tone = toneOf(row[col]);
        return tone ? TONE[tone] : undefined;
      });
      let left = Math.max(...cells.map((lines) => lines.length));
      if (left > linesThatFit() && left <= fullPageLines) nextPage();
      // A row taller than a whole page carries on over the next one.
      while (left > 0) {
        if (linesThatFit() < 1) nextPage();
        const take = Math.min(left, linesThatFit());
        drawBand(cells.map((lines) => lines.slice(0, take)), { bold: total, fill: total, colors });
        cells = cells.map((lines) => lines.slice(take));
        left -= take;
      }
    };

    drawHeader();
    for (let index = 0; index < rows.length; index += 1) {
      // Lets the browser paint, so the loader keeps moving while a long report is built.
      if (index > 0 && index % 100 === 0) await new Promise<void>((resolve) => { window.setTimeout(resolve, 0); });
      drawRow(rows[index], false);
    }
    footer.forEach((row) => drawRow(row, true));
    if (note) {
      y += 1;
      paragraph(note, 8, false);
    }
    y += 5;
  };

  if (report.companyName) paragraph(report.companyName, 13, true);
  paragraph(report.title, 11, true);
  [...report.lines, `Generated on ${formatDateTime(new Date())}`].forEach((line) => paragraph(line, 9, false));
  y += 3;
  for (const table of report.tables) await drawTable(table);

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
const EXCEL_MAX_WIDTH = 45;

/** Days since the Excel epoch, so the column sorts and filters as dates. */
function excelDate(value: string) {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  return Date.UTC(year, month - 1, day) / 86_400_000 + 25_569;
}

function numberFormat(value: number, kind: ColumnKind) {
  if (kind === 'date') return 'dd-mm-yyyy';
  if (kind === 'money') return '#,##0.00';
  if (kind === 'percent') return '0.0"%"';
  return Number.isInteger(value) ? '#,##0' : '#,##0.###';
}

export function buildReportExcel(report: Report): Blob {
  const sheet: XLSX.WorkSheet = {};
  const heights: Array<{ hpt: number }> = [];
  const put = (r: number, c: number, value: string | number, style: object) => {
    sheet[XLSX.utils.encode_cell({ r, c })] = { t: typeof value === 'number' ? 'n' : 's', v: value, s: style };
  };
  const filled = report.tables.filter((table) => table.rows.length > 0);
  const columnCount = Math.max(1, ...filled.map((table) => table.columns.length));
  const widths = Array.from({ length: columnCount }, (_, c) => Math.min(
    EXCEL_MAX_WIDTH,
    filled.reduce((width, { columns, rows, footer = [] }) => {
      const column = columns[c];
      if (!column) return width;
      return [...rows, ...footer].reduce((most, row) => Math.max(most, reportText(row[c], column.kind).length + 3), Math.max(width, column.header.length + 3));
    }, 10),
  ));

  let r = 0;
  const line = (value: string, bold: boolean, size: number) => {
    put(r, 0, value, { font: { ...FONT, bold, sz: size } });
    r += 1;
  };
  if (report.companyName) line(report.companyName, true, 14);
  line(report.title, true, 12);
  [...report.lines, `Generated on ${formatDateTime(new Date())}`].forEach((text) => line(text, false, 10));
  r += 1;

  for (const { title, columns, rows, footer = [], empty, note } of report.tables) {
    if (title) line(title, true, 11);
    if (rows.length === 0) {
      line(empty ?? 'Nothing to show.', false, 10);
      r += 1;
      continue;
    }
    columns.forEach((column, c) => put(r, c, column.header, {
      font: { ...FONT, bold: true },
      fill: FILL,
      border: BORDER,
      alignment: { horizontal: isNumeric(column.kind) ? 'right' : 'left', vertical: 'center' },
    }));
    heights[r] = { hpt: 18 };
    r += 1;
    [...rows, ...footer].forEach((row, index) => {
      const total = index >= rows.length;
      let lines = 1;
      columns.forEach(({ kind }, c) => {
        const raw = valueOf(row[c]);
        const isDate = kind === 'date' && typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}/.test(raw);
        const value = isDate ? excelDate(raw) : typeof raw === 'number' ? rounded(raw, kind) : raw ?? '';
        const tone = toneOf(row[c]);
        put(r, c, value, {
          font: { ...FONT, bold: total, ...(tone ? { color: { rgb: TONE[tone] } } : {}) },
          border: BORDER,
          alignment: { horizontal: isNumeric(kind) ? 'right' : 'left', vertical: 'top', wrapText: typeof value === 'string' },
          ...(total ? { fill: FILL } : {}),
          ...(typeof value === 'number' ? { numFmt: numberFormat(value, kind) } : {}),
        });
        // Letters differ in width, so count a little less than the column holds.
        if (typeof value === 'string') lines = Math.max(lines, wrapToWidth(value, widths[c] * 0.88, (text) => text.length).length);
      });
      heights[r] = { hpt: Math.min(EXCEL_MAX_ROW_PT, lines * EXCEL_LINE_PT + 3) };
      r += 1;
    });
    if (note) line(note, false, 9);
    r += 1;
  }

  sheet['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: r - 1, c: columnCount - 1 } });
  sheet['!cols'] = widths.map((wch) => ({ wch }));
  sheet['!rows'] = heights;
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, report.title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
  return new Blob([XLSX.write(book, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer], { type: XLSX_MIME });
}
