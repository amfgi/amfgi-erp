import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { jsPDF as JsPdf } from 'jspdf';
import * as XLSX from 'xlsx-js-style';

import { balanceSide, balanceText, ledgerColumnLabels, ledgerColumnTotals } from '@/lib/accounting/ledgerColumns';
import { formatMoney } from '@/lib/accounting/rules';

export type LedgerExportRow = {
  type: string;
  /** YYYY-MM-DD */
  date: string;
  num: number;
  account: string;
  name: string;
  memo: string;
  split: string;
  debitFils: number;
  creditFils: number;
  /** Debit less credit after this row. */
  balanceFils: number;
};

export type LedgerExportInput = {
  companyName: string;
  accountName: string;
  typeName: string;
  period: string;
  from: string;
  to: string;
  /** Debit less credit for all dates, or null when it is not known. */
  balanceFils: number | null;
  /** Debit less credit before the From date. */
  openingFils: number;
  isCash: boolean;
  hasSubaccounts: boolean;
  rows: LedgerExportRow[];
};

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function displayDate(value: string) {
  const [year, month, day] = value.slice(0, 10).split('-');
  return year && month && day ? `${day}/${month}/${year}` : value;
}

/** Days since the Excel epoch, so the column sorts and filters as dates. */
function excelDate(value: string) {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  return Date.UTC(year, month - 1, day) / 86_400_000 + 25_569;
}

function headingLines(input: LedgerExportInput) {
  const balance = input.balanceFils == null ? null : balanceSide(input.balanceFils);
  return [
    input.accountName,
    `Type: ${input.typeName}`,
    `Period: ${input.period}`,
    ...(balance
      ? [`Balance, all dates: ${formatMoney(balance.fils)} ${balance.side}${input.hasSubaccounts ? ', subaccounts included' : ''}`.trim()]
      : []),
  ];
}

function netLine(input: LedgerExportInput) {
  const labels = ledgerColumnLabels(input.isCash);
  const totals = ledgerColumnTotals(input.rows);
  const label = totals.netFils === 0 ? 'Net' : totals.netFils > 0 ? labels.netDebit : labels.netCredit;
  return { labels, totals, label };
}

/** Shown above the rows, so the first balance can be followed. Null when nothing was posted before the From date. */
function openingLabel(input: LedgerExportInput) {
  return input.openingFils === 0 ? null : `Balance before ${displayDate(input.from)}`;
}

export function ledgerFileName(input: Pick<LedgerExportInput, 'accountName' | 'from' | 'to'>, extension: 'pdf' | 'xlsx') {
  const account = input.accountName.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100).trim() || 'Account';
  return `Ledger ${account} ${input.from} to ${input.to}.${extension}`;
}

export function downloadLedgerBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Lets the browser paint, so the loader keeps moving while a long ledger is built. */
function breathe() {
  return new Promise<void>((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

/** Breaks text into lines that fit the width. A word wider than the line is broken too, so nothing is cut off. */
export function wrapToWidth(value: string, width: number, measure: (text: string) => number): string[] {
  const lines: string[] = [];
  for (const paragraph of value.split(/\r\n|\r|\n/)) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const joined = line ? `${line} ${word}` : word;
      if (measure(joined) <= width) {
        line = joined;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      for (const letter of word) {
        if (line && measure(line + letter) > width) {
          lines.push(line);
          line = '';
        }
        line += letter;
      }
    }
    lines.push(line);
  }
  return lines;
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

export async function buildLedgerPdf(input: LedgerExportInput): Promise<Blob> {
  const [{ jsPDF }, { LEDGER_BOLD_FONT }] = await Promise.all([import('jspdf'), import('@/lib/accounting/ledgerPdfFont')]);
  const pdf: JsPdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
  pdf.addFileToVFS('LedgerSans-Bold.ttf', LEDGER_BOLD_FONT);
  pdf.addFont('LedgerSans-Bold.ttf', 'LedgerSans', 'bold');
  const margin = 8;
  const pageWidth = pdf.internal.pageSize.getWidth();
  const bottom = pdf.internal.pageSize.getHeight() - margin - 5;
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
    return wrapToWidth(value.replace(/\t/g, ' '), width, (text) => widthOf(text, size, bold));
  };
  /** Draws one line. y is the baseline. */
  const draw = (value: string, x: number, y: number, size: number, bold: boolean, right = false) => {
    if (!value) return;
    if (isPlainText(value) || !probe) {
      setFont(size, bold);
      pdf.text(value, x, y, { align: right ? 'right' : 'left' });
      return;
    }
    const width = widthOf(value, size, bold);
    const height = (size / 72) * 25.4 * 1.5;
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(width * PX_PER_MM) + 4;
    canvas.height = Math.ceil(height * PX_PER_MM);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not build the PDF');
    context.font = pictureFont(size, bold);
    context.fillStyle = '#0f172a';
    context.fillText(value, 0, canvas.height * 0.72);
    const drawnW = canvas.width / PX_PER_MM;
    pdf.addImage(canvas.toDataURL('image/png'), 'PNG', right ? x - drawnW : x, y - height * 0.72, drawnW, height);
  };

  const { labels, totals, label: netLabel } = netLine(input);
  const money = (fils: number) => (fils ? formatMoney(fils) : '');
  setFont(FONT_SIZE, true);
  const widest = (values: string[], least: number) => values.reduce((width, value) => Math.max(width, pdf.getTextWidth(value) + PAD * 2 + 0.5), least);
  const numW = widest(input.rows.map((row) => String(row.num)), 12);
  const debitW = widest([labels.debit, formatMoney(totals.debitFils), formatMoney(totals.netFils), ...input.rows.map((row) => money(row.debitFils))], 24);
  const creditW = widest([labels.credit, formatMoney(totals.creditFils), formatMoney(totals.netFils), ...input.rows.map((row) => money(row.creditFils))], 24);
  const balanceW = widest(['Balance', balanceText(input.openingFils), ...input.rows.map((row) => balanceText(row.balanceFils))], 26);
  const typeW = widest(['Type', ...new Set(input.rows.map((row) => row.type))], 15);
  const dateW = 19;
  const textW = tableW - typeW - dateW - numW - debitW - creditW - balanceW;
  const shares = input.hasSubaccounts ? [0.24, 0.2, 0.32, 0.24] : [0.27, 0.43, 0.3];
  const headers = ['Type', 'Date', 'Num', ...(input.hasSubaccounts ? ['Account'] : []), 'Name', 'Memo', 'Split', labels.debit, labels.credit, 'Balance'];
  const widths = [typeW, dateW, numW, ...shares.map((share) => share * textW), debitW, creditW, balanceW];
  const moneyFrom = headers.length - 3;
  let y = margin;

  const drawBand = (cells: string[][], options: { bold?: boolean; fill?: boolean } = {}) => {
    const pad = options.fill ? PAD * 1.4 : PAD * 0.7;
    const height = Math.max(...cells.map((lines) => lines.length)) * LINE_H + pad * 2;
    if (options.fill) {
      pdf.setFillColor(241, 245, 249);
      pdf.rect(margin, y, tableW, height, 'F');
    }
    pdf.setDrawColor(170);
    pdf.setLineWidth(0.15);
    let x = margin;
    for (const width of widths) {
      pdf.rect(x, y, width, height);
      x += width;
    }
    // The text goes on last, so no fill or line can cover it.
    x = margin;
    cells.forEach((lines, index) => {
      const right = index >= moneyFrom;
      lines.forEach((line, at) => {
        draw(line, right ? x + widths[index] - PAD : x + PAD, y + pad + LINE_H * (at + 0.76), FONT_SIZE, options.bold ?? false, right);
      });
      x += widths[index];
    });
    y += height;
  };
  const drawHeader = () => drawBand(headers.map((header) => [header]), { bold: true, fill: true });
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
  heading('Account QuickReport', 11, true);
  headingLines(input).forEach((line, index) => heading(line, 9, index === 0));
  y += 2;
  drawHeader();
  const fullPageLines = Math.floor((bottom - margin - (LINE_H + PAD * 2.8) - PAD * 1.4) / LINE_H);

  const opening = openingLabel(input);
  if (opening) {
    const values = headers.map((_, index) => (index === moneyFrom - 2 ? opening : index === headers.length - 1 ? balanceText(input.openingFils) : ''));
    drawBand(values.map((value, at) => wrap(value, widths[at] - PAD * 2, FONT_SIZE, false)));
  }
  for (let index = 0; index < input.rows.length; index += 1) {
    if (index > 0 && index % 100 === 0) await breathe();
    const row = input.rows[index];
    const values = [
      row.type,
      displayDate(row.date),
      String(row.num),
      ...(input.hasSubaccounts ? [row.account] : []),
      row.name,
      row.memo,
      row.split,
      money(row.debitFils),
      money(row.creditFils),
      balanceText(row.balanceFils),
    ];
    let cells = values.map((value, at) => wrap(value, widths[at] - PAD * 2, FONT_SIZE, false));
    let left = Math.max(...cells.map((lines) => lines.length));
    if (left > linesThatFit() && left <= fullPageLines) nextPage();
    // A row taller than a whole page carries on over the next one.
    while (left > 0) {
      if (linesThatFit() < 1) nextPage();
      const take = Math.min(left, linesThatFit());
      drawBand(cells.map((lines) => lines.slice(0, take)));
      cells = cells.map((lines) => lines.slice(take));
      left -= take;
    }
  }

  if (linesThatFit() < 4) nextPage();
  const footer = (label: string, debit: string, credit: string) =>
    drawBand(headers.map((_, index) => [index === 0 ? '' : index === moneyFrom - 1 ? label : index === moneyFrom ? debit : index === moneyFrom + 1 ? credit : '']), { bold: true, fill: true });
  footer('Total', formatMoney(totals.debitFils), formatMoney(totals.creditFils));
  footer(netLabel, totals.netFils >= 0 ? formatMoney(totals.netFils) : '', totals.netFils < 0 ? formatMoney(-totals.netFils) : '');

  const pages = pdf.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) {
    pdf.setPage(page);
    draw(`Page ${page} of ${pages}`, pageWidth - margin, pdf.internal.pageSize.getHeight() - margin + 1, 7, false, true);
  }
  return pdf.output('blob');
}

// ---- Excel ----

const FONT = { name: 'Calibri', sz: 10, color: { rgb: '0F172A' } };
const edge = { style: 'thin', color: { rgb: 'A0A0A0' } };
const BORDER = { top: edge, bottom: edge, left: edge, right: edge };
const FILL = { patternType: 'solid', fgColor: { rgb: 'F1F5F9' } };
const MONEY_FORMAT = '#,##0.00';
/** Keeps the cell a number, debit less credit, and shows its side instead of a minus. */
const BALANCE_FORMAT = '#,##0.00" Debit";#,##0.00" Credit";0.00';
const EXCEL_LINE_PT = 13.5;
const EXCEL_MAX_ROW_PT = 409;

function linesInColumn(value: string, characters: number) {
  // Letters differ in width, so count a little less than the column holds.
  return wrapToWidth(value, Math.max(4, characters * 0.88), (text) => text.length).length;
}

export async function buildLedgerExcel(input: LedgerExportInput): Promise<Blob> {
  const { labels, totals, label: netLabel } = netLine(input);
  const headers = ['Type', 'Date', 'Num', ...(input.hasSubaccounts ? ['Account'] : []), 'Name', 'Memo', 'Split', labels.debit, labels.credit, 'Balance'];
  const lastCol = headers.length - 1;
  const moneyFrom = lastCol - 2;
  const creditCol = moneyFrom + 1;
  const sheet: XLSX.WorkSheet = {};
  const heights: Array<{ hpt: number }> = [];
  const put = (r: number, c: number, value: string | number, style: object) => {
    sheet[XLSX.utils.encode_cell({ r, c })] = { t: typeof value === 'number' ? 'n' : 's', v: value, s: style };
  };

  const texts = input.rows.map((row) => [...(input.hasSubaccounts ? [row.account] : []), row.name, row.memo, row.split]);
  const caps = input.hasSubaccounts ? [36, 30, 48, 36] : [32, 56, 42];
  const textWidths = caps.map((cap, index) => texts.reduce((width, row) => Math.min(cap, Math.max(width, row[index].length + 3)), 14));
  const widest = (values: string[], least: number) => values.reduce((width, value) => Math.max(width, value.length + 3), least);
  const widths = [
    widest(input.rows.map((row) => row.type), 10),
    12,
    widest(input.rows.map((row) => String(row.num)), 8),
    ...textWidths,
    widest([formatMoney(totals.debitFils), formatMoney(totals.netFils)], 14),
    widest([formatMoney(totals.creditFils), formatMoney(totals.netFils)], 14),
    widest([balanceText(input.openingFils), ...input.rows.map((row) => balanceText(row.balanceFils))], 18),
  ];

  const merges: XLSX.Range[] = [];
  const totalWidth = widths.reduce((sum, width) => sum + width, 0);
  let r = 0;
  const title = (value: string, bold: boolean, size: number) => {
    put(r, 0, value, { font: { ...FONT, bold, sz: size }, alignment: { horizontal: 'left', vertical: 'center', wrapText: true } });
    merges.push({ s: { r, c: 0 }, e: { r, c: lastCol } });
    heights[r] = { hpt: linesInColumn(value, (totalWidth * 10) / size) * size * 1.4 };
    r += 1;
  };
  if (input.companyName) title(input.companyName, true, 14);
  title('Account QuickReport', true, 12);
  headingLines(input).forEach((line, index) => title(line, index === 0, 10));
  r += 1;

  const headerRow = r;
  headers.forEach((header, c) => put(r, c, header, {
    font: { ...FONT, bold: true },
    fill: FILL,
    border: BORDER,
    alignment: { horizontal: c >= moneyFrom ? 'right' : 'left', vertical: 'center' },
  }));
  heights[r] = { hpt: 18 };
  r += 1;

  const cell = (c: number) => ({ font: FONT, border: BORDER, alignment: { horizontal: c >= moneyFrom ? 'right' : 'left', vertical: 'top', wrapText: c > 2 && c < moneyFrom } });
  const styles = headers.map((_, c) => cell(c));
  const dateStyle = { ...styles[1], numFmt: 'dd/mm/yyyy' };
  const moneyStyle = { ...styles[moneyFrom], numFmt: MONEY_FORMAT };
  const balanceStyle = { ...styles[lastCol], numFmt: BALANCE_FORMAT };
  const opening = openingLabel(input);
  if (opening) {
    headers.forEach((_, c) => put(r, c, c === moneyFrom - 2 ? opening : '', styles[c]));
    put(r, lastCol, input.openingFils / 100, balanceStyle);
    heights[r] = { hpt: linesInColumn(opening, widths[moneyFrom - 2]) * EXCEL_LINE_PT + 3 };
    r += 1;
  }
  for (let index = 0; index < input.rows.length; index += 1) {
    if (index > 0 && index % 500 === 0) await breathe();
    const row = input.rows[index];
    put(r, 0, row.type, styles[0]);
    put(r, 1, excelDate(row.date), dateStyle);
    put(r, 2, row.num, styles[2]);
    texts[index].forEach((value, at) => put(r, 3 + at, value, styles[3 + at]));
    if (row.debitFils) put(r, moneyFrom, row.debitFils / 100, moneyStyle);
    else put(r, moneyFrom, '', styles[moneyFrom]);
    if (row.creditFils) put(r, creditCol, row.creditFils / 100, moneyStyle);
    else put(r, creditCol, '', styles[creditCol]);
    put(r, lastCol, row.balanceFils / 100, balanceStyle);
    const lines = Math.max(...texts[index].map((value, at) => linesInColumn(value, textWidths[at])));
    heights[r] = { hpt: Math.min(EXCEL_MAX_ROW_PT, lines * EXCEL_LINE_PT + 3) };
    r += 1;
  }

  const footer = (label: string, debit: number | null, credit: number | null) => {
    const style = (c: number) => ({ font: { ...FONT, bold: true }, fill: FILL, border: BORDER, alignment: { horizontal: c >= moneyFrom ? 'right' : 'left', vertical: 'center' }, numFmt: MONEY_FORMAT });
    headers.forEach((_, c) => {
      const value = c === 0 ? label : c === moneyFrom ? debit : c === creditCol ? credit : null;
      put(r, c, value ?? '', style(c));
    });
    merges.push({ s: { r, c: 0 }, e: { r, c: moneyFrom - 1 } });
    heights[r] = { hpt: 18 };
    r += 1;
  };
  footer('Total', totals.debitFils / 100, totals.creditFils / 100);
  footer(netLabel, totals.netFils >= 0 ? totals.netFils / 100 : null, totals.netFils < 0 ? -totals.netFils / 100 : null);

  sheet['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: r - 1, c: lastCol } });
  sheet['!merges'] = merges;
  sheet['!cols'] = widths.map((wch) => ({ wch }));
  sheet['!rows'] = heights;
  sheet['!margins'] = { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 };

  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Ledger');
  book.Workbook = { Names: [{ Name: '_xlnm.Print_Titles', Sheet: 0, Ref: `Ledger!$${headerRow + 1}:$${headerRow + 1}` }] };
  await breathe();
  const files = unzipSync(new Uint8Array(XLSX.write(book, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer));

  // The library has no setting for landscape, fit to width or a frozen header, so they go in the sheet file.
  const sheetFile = 'xl/worksheets/sheet1.xml';
  const pane = `<pane ySplit="${headerRow + 1}" topLeftCell="A${headerRow + 2}" activePane="bottomLeft" state="frozen"/>`;
  const original = strFromU8(files[sheetFile]);
  const xml = original
    .replace(/<sheetPr\b[^>]*\/>|<sheetPr\b[^>]*>[\s\S]*?<\/sheetPr>/, '')
    .replace(/(<worksheet\b[^>]*>)/, '$1<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>')
    .replace(/<sheetView\b([^>]*)\/>/, `<sheetView$1>${pane}</sheetView>`)
    .replace(/(<pageMargins\b[^>]*\/>)/, '$1<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>');
  if (!xml.includes('<pageSetup ')) throw new Error('Could not build the Excel file');
  files[sheetFile] = strToU8(xml);
  const bytes = zipSync(files);
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return new Blob([copy], { type: XLSX_MIME });
}
