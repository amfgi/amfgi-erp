'use client';

import { Fragment, useMemo, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Paintbrush, X } from 'lucide-react';

import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/shadcn/button';
import { DocumentDateField, Field } from '@/components/documents/editor/fields';
import { PAGE_INNER_MM } from '@/components/documents/editor/pagination';
import { RichText } from '@/components/documents/editor/RichText';
import { useSheetEditor } from '@/components/documents/editor/useSheetEditor';
import { formatVatPercent } from '@/lib/accounting/vatRate';
import {
  OPTIONAL_COLUMNS,
  REQUIRED_COLUMNS,
  ROW_SHADES,
  UNIT_SUGGESTIONS,
  customColumn,
  dayText,
  deductionFils,
  emptyDeduction,
  emptyInfoRow,
  emptyProformaRow,
  emptySection,
  filsInWords,
  filsText,
  fixedColumn,
  hasColumn,
  proformaColumnWidths,
  proformaTotals,
  rowMoney,
  setPaymentShown,
  syncProformaWords,
  defaultNote,
  withJobItems,
  type ProformaColumn,
  type ProformaColumnKind,
  type ProformaDeductionRow,
  type ProformaDocument,
  type ProformaJobPrefill,
  type ProformaPayment,
  type ProformaRow,
} from '@/lib/sales/proformaDocument';
import { padImageUrl, plainText } from '@/lib/sales/quotationDocument';

const OPTIONAL_LABELS: Record<(typeof OPTIONAL_COLUMNS)[number], string> = {
  sl: 'SL. No',
  unit: 'Unit',
  percent: 'Percentage',
};

/** Printed proforma dates use slashes. The shared helper keeps dashes for quotations. */
function proformaSlashDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

/** Empty optional parts stay visible while editing and drop out of print and PDF. */
function ifFilled(filled: boolean) {
  return filled ? '' : 'sheet-if-filled';
}

function filled(value: string | null | undefined) {
  return plainText(value).length > 0 || /<img\b/i.test(String(value ?? ''));
}

function rowHasContent(row: ProformaRow) {
  return filled(row.description)
    || Boolean(row.unit.trim() || row.quantity.trim() || row.unitPrice.trim())
    || Object.values(row.extras).some((value) => filled(value));
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="quotation-edit-only inline-flex size-5 shrink-0 items-center justify-center rounded text-[#64748b] hover:bg-[#e8eef5] hover:text-[#111111]"
      onClick={onClick}
    >
      <X className="size-3" />
    </button>
  );
}

function SideButton({ children, onClick, hint }: { children: ReactNode; onClick: () => void; hint?: string }) {
  return (
    <button type="button" onClick={onClick} className="w-full cursor-pointer rounded-md border border-border bg-background px-3 py-2 text-left hover:bg-muted/50">
      <span className="block text-sm font-medium">{children}</span>
      {hint ? <span className="block text-[11px] text-muted-foreground">{hint}</span> : null}
    </button>
  );
}

function SideToggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-sm hover:bg-muted/40">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className="size-4" />
      {label}
    </label>
  );
}

/** Drag a row's bottom edge to set its height; double-click goes back to auto. */
function startRowResize(
  event: ReactPointerEvent<HTMLElement>,
  document: ProformaDocument,
  key: string,
  onChange: (heights: Record<string, number>) => void,
) {
  event.preventDefault();
  event.stopPropagation();
  const row = event.currentTarget.closest('tr');
  const startY = event.clientY;
  const startMm = document.rowHeights?.[key] ?? ((row?.getBoundingClientRect().height || 0) * 25.4) / 96;
  let last = startMm;
  const move = (moveEvent: PointerEvent) => {
    const heightMm = Math.min(80, Math.max(4, Math.round((startMm + ((moveEvent.clientY - startY) * 25.4) / 96) * 2) / 2));
    if (heightMm === last) return;
    last = heightMm;
    onChange({ ...(document.rowHeights ?? {}), [key]: heightMm });
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

function rowHeightStyle(mm: number | undefined): CSSProperties | undefined {
  return mm ? { height: `${mm}mm` } : undefined;
}

function startColumnResize(
  event: ReactPointerEvent<HTMLElement>,
  document: ProformaDocument,
  key: string,
  nextKey: string,
  onChange: (widths: Record<string, number>) => void,
) {
  event.preventDefault();
  event.stopPropagation();
  const table = event.currentTarget.closest('table');
  const tableWidth = table?.getBoundingClientRect().width || 1;
  const startX = event.clientX;
  const start = proformaColumnWidths(document);
  const move = (moveEvent: PointerEvent) => {
    const delta = ((moveEvent.clientX - startX) / tableWidth) * 100;
    let current = start[key] + delta;
    let neighbor = start[nextKey] - delta;
    if (current < 4) {
      neighbor -= 4 - current;
      current = 4;
    }
    if (neighbor < 4) {
      current -= 4 - neighbor;
      neighbor = 4;
    }
    onChange({ ...start, [key]: current, [nextKey]: neighbor });
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

export function ProformaSheet({
  document,
  onChange,
  readOnly = false,
  proformaNumber,
  invoiceNumber,
  letterheadUrl,
  vatHundredths,
  companyName,
  jobPayments = [],
  jobItems = [],
}: {
  document: ProformaDocument;
  onChange?: (document: ProformaDocument) => void;
  readOnly?: boolean;
  proformaNumber: string;
  /** Set on an invoice: its number shows first, and the proforma number (if any) as the reference. */
  invoiceNumber?: string;
  letterheadUrl?: string | null;
  vatHundredths: number | null;
  companyName: string;
  /** Payments already recorded for the chosen job; each can be shown on the sheet or left off. */
  jobPayments?: Array<ProformaPayment & { reference: string }>;
  /** The chosen job's quoted items, offered for the item table. */
  jobItems?: ProformaJobPrefill['items'];
}) {
  const [shadeRow, setShadeRow] = useState<string | null>(null);
  const [removeRow, setRemoveRow] = useState<ProformaRow | null>(null);
  const totals = proformaTotals(document, vatHundredths);
  const usePercent = hasColumn(document, 'percent');
  const vatLabel = vatHundredths == null ? 'VAT' : `${formatVatPercent(vatHundredths)}% VAT`;
  // Older proformas kept a separate Notes block; it shows only while it still has text.
  const showNotes = filled(document.notes);
  const showSign = document.showReceiver || document.showStamp;
  // A row with nothing in it is only a place to type; it stays off the PDF.
  const shownRows = useMemo(() => (readOnly ? document.rows.filter(rowHasContent) : document.rows), [document.rows, readOnly]);
  const blockIds = useMemo(() => [
    'header',
    'items',
    ...shownRows.slice(1).map((row) => `row:${row.id}`),
    ...(readOnly ? [] : ['items-tools']),
    'totals',
    ...(showNotes ? ['notes'] : []),
    ...document.sections.map((section) => section.id),
    ...(showSign ? ['sign'] : []),
  ], [document.sections, readOnly, shownRows, showNotes, showSign]);

  const editor = useSheetEditor<ProformaDocument>({
    document,
    onChange,
    readOnly,
    blockIds,
    normalize: (next) => syncProformaWords(next, vatHundredths),
    layoutKey: `${proformaNumber}|${vatHundredths}`,
  });
  const { sheetRef, pages, edit, act } = editor;
  /** A row that came from a recorded payment stays off once removed, so choosing the job again does not bring it back. */
  function removeDeduction(deduction: ProformaDeductionRow) {
    const deductions = document.deductions.filter((entry) => entry.id !== deduction.id);
    if (!deduction.source) {
      act({ ...document, deductions });
      return;
    }
    act({ ...document, deductions, skippedPayments: [...new Set([...(document.skippedPayments ?? []), deduction.source])] });
  }
  const pad = padImageUrl(letterheadUrl);
  const widths = proformaColumnWidths(document);

  /** Resize handles on a cell: the right edge sets the column width, the bottom edge the row height. */
  function cellEdges(rowKey: string, column: ProformaColumn, next: ProformaColumn | undefined) {
    if (readOnly) return null;
    return (
      <>
        {next ? (
          <span
            role="separator"
            aria-orientation="vertical"
            title="Drag to change the column width"
            className="quotation-edit-only absolute bottom-2 right-0 top-0 z-20 w-2 cursor-col-resize"
            onPointerDown={(event) => {
              editor.pushHistory();
              startColumnResize(event, document, column.id, next.id, (nextWidths) => editor.update({ ...editor.documentRef.current, widths: nextWidths }));
            }}
          />
        ) : null}
        <span
          role="separator"
          aria-orientation="horizontal"
          title="Drag to change the row height. Double-click for auto."
          className="quotation-edit-only absolute inset-x-0 bottom-0 z-10 h-2 cursor-row-resize"
          onPointerDown={(event) => {
            editor.pushHistory();
            startRowResize(event, document, rowKey, (rowHeights) => editor.update({ ...editor.documentRef.current, rowHeights }));
          }}
          onDoubleClick={() => {
            const rowHeights = { ...(document.rowHeights ?? {}) };
            delete rowHeights[rowKey];
            act({ ...document, rowHeights: Object.keys(rowHeights).length ? rowHeights : undefined });
          }}
        />
      </>
    );
  }

  function setRow(rowId: string, patch: Partial<ProformaRow>, key: string) {
    edit({ ...document, rows: document.rows.map((row) => (row.id === rowId ? { ...row, ...patch } : row)) }, `${key}:${rowId}`);
  }

  function addColumn(kind: ProformaColumnKind) {
    if (kind === 'custom') {
      if (document.columns.filter((column) => column.kind === 'custom').length >= 4) return;
      const column = customColumn();
      const at = document.columns.findIndex((entry) => entry.kind === 'total');
      const columns = [...document.columns];
      columns.splice(at < 0 ? columns.length : at, 0, column);
      act({ ...document, columns, rows: document.rows.map((row) => ({ ...row, extras: { ...row.extras, [column.id]: '' } })) });
      return;
    }
    if (hasColumn(document, kind)) return;
    const column = fixedColumn(kind);
    const columns = [...document.columns];
    if (kind === 'sl') columns.unshift(column);
    else if (kind === 'unit') columns.splice(Math.max(0, columns.findIndex((entry) => entry.kind === 'description') + 1), 0, column);
    else columns.splice(Math.max(0, columns.findIndex((entry) => entry.kind === 'total')), 0, column);
    act({ ...document, columns });
  }

  function removeColumn(column: ProformaColumn) {
    if (REQUIRED_COLUMNS.includes(column.kind)) return;
    const rows = column.kind === 'custom'
      ? document.rows.map((row) => {
          const extras = { ...row.extras };
          delete extras[column.id];
          return { ...row, extras };
        })
      : document.rows;
    const widthsLeft = { ...(document.widths ?? {}) };
    delete widthsLeft[column.id];
    act({ ...document, columns: document.columns.filter((entry) => entry.id !== column.id), rows, widths: widthsLeft });
  }

  function moveColumn(columnId: string, direction: -1 | 1) {
    const index = document.columns.findIndex((column) => column.id === columnId);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= document.columns.length) return;
    const columns = [...document.columns];
    [columns[index], columns[target]] = [columns[target], columns[index]];
    act({ ...document, columns });
  }

  function moveSection(sectionId: string, direction: -1 | 1) {
    const index = document.sections.findIndex((section) => section.id === sectionId);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= document.sections.length) return;
    const sections = [...document.sections];
    [sections[index], sections[target]] = [sections[target], sections[index]];
    act({ ...document, sections });
  }

  let serial = 0;
  const serials = new Map<string, number>();
  for (const row of document.rows) {
    if (filled(row.description) || rowMoney(row, usePercent)) {
      serial += 1;
      serials.set(row.id, serial);
    }
  }

  function cell(row: ProformaRow, column: ProformaColumn) {
    if (column.kind === 'sl') return <span className="block text-center">{serials.get(row.id) ?? ''}</span>;
    if (column.kind === 'description') {
      return <RichText value={row.description} readOnly={readOnly} onChange={(description) => setRow(row.id, { description }, 'description')} />;
    }
    if (column.kind === 'custom') {
      return (
        <RichText
          value={row.extras[column.id] ?? ''}
          readOnly={readOnly}
          className="text-center"
          onChange={(value) => setRow(row.id, { extras: { ...row.extras, [column.id]: value } }, column.id)}
        />
      );
    }
    if (column.kind === 'unit') {
      return readOnly ? <span className="block text-center">{row.unit}</span> : (
        <input
          value={row.unit}
          list="proforma-units"
          maxLength={20}
          aria-label="Unit"
          className="w-full bg-transparent text-center outline-none"
          onChange={(event) => setRow(row.id, { unit: event.target.value }, 'unit')}
        />
      );
    }
    if (column.kind === 'total') {
      const money = rowMoney(row, usePercent);
      return <span className="block text-right tabular-nums">{money ? filsText(money.totalFils) : ''}</span>;
    }
    const key = column.kind as 'quantity' | 'unitPrice' | 'percent';
    if (readOnly) {
      const value = row[key];
      const money = rowMoney(row, usePercent);
      const shown = key === 'percent' && value && money
        ? `${value}%`
        : key === 'unitPrice' && money
          ? filsText(money.unitPriceFils)
          : value;
      return <span className={`block tabular-nums ${key === 'unitPrice' ? 'text-right' : 'text-center'}`}>{shown}</span>;
    }
    return (
      <span className="flex items-center">
        <input
          value={row[key]}
          inputMode="decimal"
          aria-label={column.name}
          className={`min-w-0 flex-1 bg-transparent tabular-nums outline-none ${key === 'unitPrice' ? 'text-right' : 'text-center'}`}
          onChange={(event) => setRow(row.id, { [key]: event.target.value } as Partial<ProformaRow>, key)}
        />
        {key === 'percent' ? <span>%</span> : null}
      </span>
    );
  }

  function renderHeader() {
    const customerRows: Array<{ key: 'address' | 'trn' | 'contact' | 'phone'; label: string }> = [
      { key: 'address', label: 'P.O Box' },
      { key: 'trn', label: 'TRN' },
      { key: 'contact', label: 'Contact person' },
      { key: 'phone', label: 'Tel' },
    ];
    return (
      <div>
        <RichText
          value={document.title}
          readOnly={readOnly}
          className="quotation-doc-title text-center text-[14pt] font-bold underline"
          style={{ fontSize: '14pt', fontWeight: 700 }}
          onChange={(title) => edit({ ...document, title }, 'title')}
        />
        <div className="text-center text-[10pt] font-semibold">
          <span>TRN:</span>
          <Field value={document.trn} readOnly={readOnly} className="inline-block w-[48mm] text-left" onChange={(trn) => edit({ ...document, trn }, 'trn')} />
        </div>
        <div className="mt-1.5 grid grid-cols-[42%_58%] border border-black text-[9.5pt] leading-snug">
          <div className="border-r border-black px-2 py-0.5">
            <div className="flex items-center gap-1"><span className="w-[24mm] shrink-0 font-semibold">Date</span><span>:</span>{readOnly ? proformaSlashDate(document.date) : <DocumentDateField value={document.date} onChange={(date) => edit({ ...document, date }, 'date')} />}</div>
            {readOnly && !filled(document.lpoNumber) ? null : <div className={`flex items-start gap-1 ${ifFilled(filled(document.lpoNumber))}`}><span className="w-[24mm] shrink-0 font-semibold">LPO No</span><span>:</span><RichText value={document.lpoNumber} readOnly={readOnly} className="min-w-0 flex-1" onChange={(lpoNumber) => edit({ ...document, lpoNumber }, 'lpo')} /></div>}
            {invoiceNumber ? <div className="flex items-start gap-1"><span className="w-[24mm] shrink-0 font-semibold">Inv No</span><span>:</span><span className="min-w-0 flex-1">{invoiceNumber}</span></div> : null}
            {invoiceNumber && !proformaNumber ? null : <div className="flex items-start gap-1"><span className="w-[24mm] shrink-0 font-semibold">Pro. Inv No</span><span>:</span><span className="min-w-0 flex-1">{proformaNumber}</span></div>}
            {readOnly && !filled(document.woNumber) ? null : <div className={`flex items-start gap-1 ${ifFilled(filled(document.woNumber))}`}><span className="w-[24mm] shrink-0 font-semibold">W.O No</span><span>:</span><RichText value={document.woNumber} readOnly={readOnly} className="min-w-0 flex-1" onChange={(woNumber) => edit({ ...document, woNumber }, 'wo')} /></div>}
            {document.infoRows.map((row) => (readOnly && !filled(row.value) ? null : (
              <div key={row.id} className={`flex items-start gap-1 ${ifFilled(filled(row.value))}`}>
                <RichText value={row.label} readOnly={readOnly} className="w-[24mm] shrink-0 font-semibold" onChange={(label) => edit({ ...document, infoRows: document.infoRows.map((entry) => (entry.id === row.id ? { ...entry, label } : entry)) }, `info-label:${row.id}`)} />
                <span>:</span>
                <RichText value={row.value} readOnly={readOnly} className="min-w-0 flex-1" onChange={(value) => edit({ ...document, infoRows: document.infoRows.map((entry) => (entry.id === row.id ? { ...entry, value } : entry)) }, `info-value:${row.id}`)} />
                {readOnly ? null : <RemoveButton label="Remove row" onClick={() => act({ ...document, infoRows: document.infoRows.filter((entry) => entry.id !== row.id) })} />}
              </div>
            )))}
            {readOnly ? null : (
              <button type="button" className="quotation-edit-only text-[10px] text-slate-500" onClick={() => act({ ...document, infoRows: [...document.infoRows, emptyInfoRow()] })}>Add info row</button>
            )}
          </div>
          <div className="px-2 py-0.5">
            {readOnly && !filled(document.customer.name) ? null : (
              <div className={ifFilled(filled(document.customer.name))}>
                <RichText
                  value={document.customer.name}
                  readOnly={readOnly}
                  className="font-semibold"
                  onChange={(value) => edit({ ...document, customer: { ...document.customer, name: value } }, 'customer-name')}
                />
              </div>
            )}
            {customerRows.map(({ key, label }) => (readOnly && !filled(document.customer[key]) ? null : (
              <div key={key} className={`flex items-start gap-1 ${ifFilled(filled(document.customer[key]))}`}>
                <span className="w-[26mm] shrink-0 font-semibold">{label}</span>
                <span>:</span>
                <RichText
                  value={document.customer[key]}
                  readOnly={readOnly}
                  className="min-w-0 flex-1"
                  onChange={(value) => edit({ ...document, customer: { ...document.customer, [key]: value } }, `customer-${key}`)}
                />
              </div>
            )))}
            {readOnly && !filled(document.project) ? null : (
              <div className={`flex items-start gap-1 ${ifFilled(filled(document.project))}`}>
                <span className="w-[26mm] shrink-0 font-semibold">Project</span>
                <span>:</span>
                <RichText value={document.project} readOnly={readOnly} className="min-w-0 flex-1" onChange={(project) => edit({ ...document, project }, 'project')} />
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  function itemColgroup() {
    return (
      <colgroup>
        {document.columns.map((column) => <col key={column.id} style={{ width: `${widths[column.id]}%` }} />)}
      </colgroup>
    );
  }

  function itemRow(row: ProformaRow) {
    const columns = document.columns;
    return (
              <tr key={row.id} className="group/row align-top" style={{ ...(row.shade ? { backgroundColor: row.shade } : {}), ...rowHeightStyle(document.rowHeights?.[row.id]) }}>
                {columns.map((column, index) => (
                  <td key={column.id} className="relative border border-black px-1 py-0.5" style={rowHeightStyle(document.rowHeights?.[row.id])}>
                    {cell(row, column)}
                    {cellEdges(row.id, column, columns[index + 1])}
                    {!readOnly && index === columns.length - 1 ? (
                      <span className={`quotation-edit-only absolute right-0.5 top-0.5 z-30 items-center gap-0.5 rounded border border-[#d4d4d4] shadow-sm ${shadeRow === row.id ? 'flex' : 'hidden group-hover/row:flex group-focus-within/row:flex'}`} style={{ backgroundColor: '#ffffff' }}>
                        <button type="button" aria-label="Row colour" title="Row colour" className="inline-flex size-5 items-center justify-center rounded text-[#64748b] hover:bg-[#e8eef5]" onClick={() => setShadeRow((open) => (open === row.id ? null : row.id))}>
                          <Paintbrush className="size-3" />
                        </button>
                        <RemoveButton label="Remove row" onClick={() => (filled(row.description) || row.quantity || row.unitPrice ? setRemoveRow(row) : act({ ...document, rows: document.rows.filter((entry) => entry.id !== row.id) }))} />
                        {shadeRow === row.id ? (
                          <span className="absolute right-0 top-6 z-40 flex gap-1 rounded border border-[#d4d4d4] p-1 shadow" style={{ backgroundColor: '#ffffff', color: '#111111' }}>
                            {ROW_SHADES.map((shade) => (
                              <button key={shade} type="button" aria-label={`Colour ${shade}`} className="size-4 rounded border border-slate-300" style={{ backgroundColor: shade }} onClick={() => { act({ ...document, rows: document.rows.map((entry) => (entry.id === row.id ? { ...entry, shade } : entry)) }); setShadeRow(null); }} />
                            ))}
                            <button type="button" className="px-1 text-[10px]" onClick={() => { act({ ...document, rows: document.rows.map((entry) => (entry.id === row.id ? { ...entry, shade: undefined } : entry)) }); setShadeRow(null); }}>None</button>
                          </span>
                        ) : null}
                      </span>
                    ) : null}
                  </td>
                ))}
              </tr>
    );
  }

  /** The column titles with the first row, so a title never sits alone at the bottom of a page. */
  function renderItems() {
    const columns = document.columns;
    const first = shownRows[0];
    return (
      <table className="quotation-item-table w-full table-fixed border-collapse border border-black text-[9.5pt] leading-snug">
        {itemColgroup()}
          <thead>
            <tr className="bg-[#d9e2f3] text-center text-[9pt] font-semibold leading-tight" style={rowHeightStyle(document.rowHeights?.header)}>
              {columns.map((column, index) => {
                const next = columns[index + 1];
                return (
                  <th key={column.id} className="relative border border-black px-1 py-0.5 align-middle" style={rowHeightStyle(document.rowHeights?.header)}>
                    {readOnly ? column.name : (
                      <span className="flex flex-col items-center gap-0.5">
                        <textarea
                          value={column.name}
                          aria-label="Column name"
                          maxLength={60}
                          rows={1}
                          className="w-full resize-none overflow-hidden bg-transparent text-center font-semibold leading-tight outline-none"
                          style={{ fieldSizing: 'content' } as CSSProperties}
                          onChange={(event) => edit({ ...document, columns: columns.map((entry) => (entry.id === column.id ? { ...entry, name: event.target.value.replace(/\n/g, ' ') } : entry)) }, `column:${column.id}`)}
                        />
                        <span className="quotation-edit-only flex items-center gap-0.5 font-normal text-slate-500">
                          <button type="button" aria-label="Move column left" title="Move left" disabled={index === 0} className="disabled:opacity-30" onClick={() => moveColumn(column.id, -1)}><ChevronLeft className="size-3" /></button>
                          <button type="button" aria-label="Move column right" title="Move right" disabled={index === columns.length - 1} className="disabled:opacity-30" onClick={() => moveColumn(column.id, 1)}><ChevronRight className="size-3" /></button>
                          {REQUIRED_COLUMNS.includes(column.kind) ? null : <RemoveButton label="Remove column" onClick={() => removeColumn(column)} />}
                        </span>
                      </span>
                    )}
                    {cellEdges('header', column, next)}
                  </th>
                );
              })}
            </tr>
          </thead>
        {first ? <tbody>{itemRow(first)}</tbody> : null}
      </table>
    );
  }

  /** Every further row is its own block, so a page break falls between rows, not through one. */
  function renderItemRow(rowId: string) {
    const row = document.rows.find((entry) => entry.id === rowId);
    if (!row) return null;
    return (
      <table className="quotation-item-table sheet-joined w-full table-fixed border-collapse border border-black text-[9.5pt] leading-snug">
        {itemColgroup()}
        <tbody>{itemRow(row)}</tbody>
      </table>
    );
  }

  function renderItemTools() {
    return (
      <div>
        {readOnly ? null : (
          <div className="quotation-edit-only flex flex-wrap gap-3 pt-1 text-xs text-slate-600">
            <button type="button" className="cursor-pointer" onClick={() => act({ ...document, rows: [...document.rows, emptyProformaRow()] })}>Add item row</button>
            {document.columns.filter((column) => column.kind === 'custom').length < 4 ? (
              <button type="button" className="cursor-pointer" onClick={() => addColumn('custom')}>Add column</button>
            ) : null}
          </div>
        )}
        <datalist id="proforma-units">
          {UNIT_SUGGESTIONS.map((unit) => <option key={unit} value={unit} />)}
        </datalist>
      </div>
    );
  }

  function renderTotals() {
    // A proforma saved before the sheet existed has no words yet; show the automatic ones.
    const words = syncProformaWords(document, vatHundredths);
    const totalShare = widths.total ?? 15;
    const row = (key: string, label: ReactNode, amount: ReactNode, strong = false, extra?: ReactNode, className = '') => (
      <tr key={key} className={`${strong ? 'font-bold' : ''} ${className}`}>
        <td className="border border-black px-2 py-0.5 text-center">{label}</td>
        <td className="relative border border-black px-1 py-0.5 text-right tabular-nums">{amount}{extra}</td>
      </tr>
    );
    return (
      <div>
        <table className={`quotation-item-table w-full table-fixed border-collapse border border-black text-[9.5pt] leading-snug ${readOnly ? 'sheet-joined' : ''}`}>
          <colgroup>
            <col style={{ width: `${100 - totalShare}%` }} />
            <col style={{ width: `${totalShare}%` }} />
          </colgroup>
          <tbody>
            {row('subtotal', 'SUB TOTAL', filsText(totals.subtotalFils), true)}
            {document.includeVat ? row('vat', vatLabel, filsText(totals.vatFils)) : null}
            {document.deductions.length ? row('gross', 'SUB TOTAL', filsText(totals.grossFils), true) : null}
            {!readOnly && totals.deductionFils > totals.grossFils ? (
              <tr key="too-much" className="quotation-edit-only">
                <td colSpan={2} className="border border-black px-2 py-0.5 text-center text-[9pt] font-semibold" style={{ color: '#dc2626' }}>
                  Payment received is more than the total. Lower it to save.
                </td>
              </tr>
            ) : null}
            {document.deductions.map((deduction) => {
              const fils = deductionFils(deduction);
              if (readOnly && fils <= 0) return null;
              return row(
                deduction.id,
                <span className="relative block">
                  {readOnly ? null : (
                    <span className="quotation-edit-only absolute left-0 top-0 z-10">
                      <RemoveButton label="Remove payment row" onClick={() => removeDeduction(deduction)} />
                    </span>
                  )}
                  <RichText value={deduction.label} readOnly={readOnly} className="px-6 text-center" onChange={(label) => edit({ ...document, deductions: document.deductions.map((entry) => (entry.id === deduction.id ? { ...entry, label } : entry)) }, `deduction-label:${deduction.id}`)} />
                </span>,
                readOnly ? `(${filsText(fils)})` : (
                  <span className="flex items-center justify-end">
                    (<input
                      value={deduction.amount}
                      inputMode="decimal"
                      aria-label="Amount received"
                      readOnly={Boolean(deduction.source)}
                      title={deduction.source ? 'From the payment recorded for this job' : undefined}
                      className="w-full min-w-0 bg-transparent text-right tabular-nums outline-none"
                      onChange={(event) => edit({ ...document, deductions: document.deductions.map((entry) => (entry.id === deduction.id ? { ...entry, amount: event.target.value } : entry)) }, `deduction-amount:${deduction.id}`)}
                    />)
                  </span>
                ),
                false,
                undefined,
                fils > 0 ? '' : 'sheet-if-filled',
              );
            })}
            {row('grand', 'GRAND TOTAL', filsText(totals.grandFils), true, undefined, 'bg-[#d9e2f3]')}
            {readOnly && !filled(words.amountWords) ? null : (
              <tr className={ifFilled(filled(words.amountWords))}>
                <td colSpan={2} className="border border-black px-2 py-0.5 text-left">
                  <div className="flex items-start gap-1">
                    <span className="shrink-0 font-semibold">IN WORDS:</span>
                    <RichText
                      value={words.amountWords}
                      readOnly={readOnly}
                      className="min-w-0 flex-1 font-semibold"
                      onChange={(amountWords) => edit({ ...document, amountWords, amountWordsCustomized: true }, 'words')}
                    />
                    {!readOnly && document.amountWordsCustomized ? (
                      <button type="button" className="quotation-edit-only shrink-0 rounded border border-slate-400 px-1 text-[10px]" onClick={() => act({ ...document, amountWordsCustomized: false, amountWords: filsInWords(totals.grandFils) })}>Auto</button>
                    ) : null}
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {readOnly ? null : (
          <div className="quotation-edit-only flex gap-3 pt-1 text-xs text-slate-600">
            <button type="button" className="cursor-pointer" onClick={() => act({ ...document, deductions: [...document.deductions, emptyDeduction()] })}>Add payment received row</button>
          </div>
        )}
        {document.showNote === false || (readOnly && !filled(words.note)) ? null : (
          <div className={`mt-1.5 flex items-start gap-1 border border-black bg-[#fff59d] px-2 py-0.5 text-[9.5pt] leading-snug ${ifFilled(filled(words.note))}`}>
            <span className="shrink-0 font-semibold">Note:</span>
            <RichText value={words.note} readOnly={readOnly} className="min-w-0 flex-1" onChange={(note) => edit({ ...document, note, noteCustomized: true }, 'note')} />
            {!readOnly && document.noteCustomized ? (
              <button type="button" className="quotation-edit-only shrink-0 rounded border border-slate-400 px-1 text-[10px]" onClick={() => act({ ...document, noteCustomized: false, note: defaultNote(totals.grandFils) })}>Auto</button>
            ) : null}
          </div>
        )}
      </div>
    );
  }

  function renderNotes() {
    return (
      <div className="text-[9.5pt] leading-snug">
        <p className="font-semibold underline">Notes:</p>
        <RichText value={document.notes} readOnly={readOnly} allowTable className="mt-0.5 min-h-[6mm] w-full" onChange={(notes) => edit({ ...document, notes }, 'notes')} />
      </div>
    );
  }

  function renderSection(sectionId: string) {
    const section = document.sections.find((entry) => entry.id === sectionId);
    if (!section) return null;
    const index = document.sections.indexOf(section);
    return (
      <div className={readOnly ? '' : 'quotation-draft-box rounded-md border border-dashed border-slate-400 px-2 py-1'}>
        <div className="flex items-start gap-1">
          <RichText value={section.name} readOnly={readOnly} className="min-w-0 flex-1 text-[10pt] font-semibold" onChange={(name) => edit({ ...document, sections: document.sections.map((entry) => (entry.id === section.id ? { ...entry, name } : entry)) }, `section-name:${section.id}`)} />
          {readOnly ? null : (
            <span className="quotation-edit-only flex items-center gap-0.5 text-slate-500">
              <button type="button" aria-label="Move section up" title="Move up" disabled={index === 0} className="disabled:opacity-30" onClick={() => moveSection(section.id, -1)}><ChevronUp className="size-3.5" /></button>
              <button type="button" aria-label="Move section down" title="Move down" disabled={index === document.sections.length - 1} className="disabled:opacity-30" onClick={() => moveSection(section.id, 1)}><ChevronDown className="size-3.5" /></button>
              <RemoveButton label="Remove section" onClick={() => act({ ...document, sections: document.sections.filter((entry) => entry.id !== section.id) })} />
            </span>
          )}
        </div>
        <RichText value={section.body} readOnly={readOnly} allowTable className="mt-0.5 min-h-[5mm] w-full text-[9.5pt] leading-snug" onChange={(body) => edit({ ...document, sections: document.sections.map((entry) => (entry.id === section.id ? { ...entry, body } : entry)) }, `section-body:${section.id}`)} />
      </div>
    );
  }

  function renderSign() {
    return (
      <div className="grid grid-cols-2 items-end gap-10 pt-3 text-[9.5pt]">
        <div>
          {document.showReceiver ? (
            <>
              <div>Receiver&apos;s Name:</div>
              <div className="h-[7mm]" />
              <div>Receiver&apos;s Sign:</div>
            </>
          ) : null}
        </div>
        <div className="flex flex-col justify-end text-center">
          {document.showStamp ? (
            <>
              <div className="h-[14mm]" />
              <div className="font-semibold">{companyName}</div>
            </>
          ) : null}
        </div>
      </div>
    );
  }

  function renderBlock(id: string) {
    if (id === 'items') return renderItems();
    if (id === 'items-tools') return renderItemTools();
    if (id.startsWith('row:')) return renderItemRow(id.slice(4));
    if (id === 'totals') return renderTotals();
    if (id === 'notes') return renderNotes();
    if (id === 'sign') return renderSign();
    return renderSection(id);
  }

  return (
    <div ref={sheetRef} className="quotation-sheet flex w-full min-w-0 max-w-full items-start gap-4">
      {readOnly ? null : (
        <aside className="quotation-edit-only sticky top-0 z-20 w-56 shrink-0 self-start">
          <div className="max-h-[calc(100dvh-5rem)] space-y-3 overflow-y-auto">
            <div className="rounded-lg border border-border bg-background p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Item table</p>
              <div className="mt-2 flex flex-col">
                {OPTIONAL_COLUMNS.map((kind) => (
                  <SideToggle
                    key={kind}
                    label={`${OPTIONAL_LABELS[kind]} column`}
                    checked={hasColumn(document, kind)}
                    onChange={(checked) => {
                      if (checked) addColumn(kind);
                      else {
                        const column = document.columns.find((entry) => entry.kind === kind);
                        if (column) removeColumn(column);
                      }
                    }}
                  />
                ))}
              </div>
              <div className="mt-2">
                <SideButton onClick={() => addColumn('custom')} hint="A column you name yourself">+ Custom column</SideButton>
              </div>
              {jobItems.length ? (
                <div className="mt-2">
                  <SideButton onClick={() => act(withJobItems(document, jobItems))} hint={`${jobItems.length} quoted item${jobItems.length === 1 ? '' : 's'}; replaces the rows`}>Fill items from job</SideButton>
                </div>
              ) : null}
            </div>
            <div className="rounded-lg border border-border bg-background p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Totals</p>
              <div className="mt-2 flex flex-col gap-2">
                <SideToggle label={`Add ${vatLabel}`} checked={document.includeVat} onChange={(includeVat) => act({ ...document, includeVat })} />
                <SideButton onClick={() => act({ ...document, deductions: [...document.deductions, emptyDeduction()] })} hint="Taken off the grand total">+ Payment received</SideButton>
              </div>
              {jobPayments.length ? (
                <div className="mt-2 border-t border-border pt-2">
                  <p className="text-[11px] font-semibold text-muted-foreground">Received for this job</p>
                  <div className="mt-1 flex flex-col">
                    {jobPayments.map((payment) => (
                      <SideToggle
                        key={payment.key}
                        label={`${filsText(payment.amountFils)} on ${dayText(payment.date)}, ${payment.reference}`}
                        checked={document.deductions.some((row) => row.source === payment.key)}
                        onChange={(shown) => act(setPaymentShown(document, payment, shown))}
                      />
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
            <div className="rounded-lg border border-border bg-background p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Add to the sheet</p>
              <div className="mt-2 flex flex-col gap-2">
                <SideButton onClick={() => act({ ...document, infoRows: [...document.infoRows, emptyInfoRow()] })} hint="Quotation No, payment term">+ Info row</SideButton>
                <SideButton onClick={() => act({ ...document, sections: [...document.sections, emptySection()] })} hint="Bank details, terms, anything">+ Custom section</SideButton>
                <SideToggle
                  label="Note"
                  checked={document.showNote !== false}
                  onChange={(shown) => {
                    if (!shown) {
                      act({ ...document, showNote: false });
                      return;
                    }
                    const next = { ...document };
                    delete next.showNote;
                    // Coming back empty, the note starts again from the automatic text.
                    act(filled(document.note) ? next : { ...next, noteCustomized: false });
                  }}
                />
                <SideToggle label="Receiver's sign" checked={document.showReceiver} onChange={(showReceiver) => act({ ...document, showReceiver })} />
                <SideToggle label="Company sign & stamp" checked={document.showStamp} onChange={(showStamp) => act({ ...document, showStamp })} />
              </div>
            </div>
          </div>
        </aside>
      )}

      <div className="min-w-0 flex-1">
        {editor.toolbar}
        <div className="quotation-pages flex w-full max-w-full flex-col gap-8 overflow-x-auto py-2">
          {pages.map((page, pageIndex) => (
            <article key={pageIndex} className="quotation-page quotation-pad relative mx-auto shrink-0 overflow-hidden shadow" style={{ width: '210mm', height: '297mm', maxHeight: '297mm', overflow: 'hidden', fontFamily: 'Calibri, Candara, Arial, sans-serif' }}>
              {/* eslint-disable-next-line @next/next/no-img-element -- the pad must be a plain image for the PDF capture */}
              <img src={pad} alt="" className="pointer-events-none absolute inset-0 h-full w-full object-fill" />
              <div className="relative z-[1] h-full px-[14mm] pb-[26mm] pt-[40mm]">
                <div data-quotation-frame className="flex flex-col overflow-hidden" style={{ height: `${PAGE_INNER_MM}mm` }}>
                  {page.some((slice) => slice.id === 'header') ? <div data-break="header" className="shrink-0">{renderHeader()}</div> : null}
                  {page.filter((slice) => slice.id !== 'header').map((slice, sliceIndex) => {
                    const isFirst = slice.top === 0;
                    // A table that follows the one above shares its line; at the top of a page it draws its own.
                    const pageTop = sliceIndex === 0 && !page.some((entry) => entry.id === 'header');
                    const gap = slice.id === 'totals' || slice.id === 'items-tools' || slice.id.startsWith('row:') ? 0 : 2;
                    return (
                      <Fragment key={`${slice.id}:${slice.top}`}>
                      {/* The sign block sits at the foot of its page, like the printed form. */}
                      {slice.id === 'sign' && isFirst ? <div aria-hidden className="min-h-0 flex-1" /> : null}
                      <section
                        data-break={isFirst ? slice.id : undefined}
                        data-block={slice.id}
                        data-page-top={pageTop ? '' : undefined}
                        className="quotation-section sheet-full-width relative shrink-0"
                        style={{ marginTop: isFirst ? `${gap}mm` : 0 }}
                      >
                        <div data-slice-clip data-slice-mirror={isFirst ? undefined : ''} inert={isFirst ? undefined : true} style={slice.height > 0 ? { height: slice.height, overflow: 'hidden' } : undefined}>
                          <div className="quotation-block-full" style={slice.top > 0 ? { marginTop: -slice.top } : undefined}>
                            {renderBlock(slice.id)}
                          </div>
                        </div>
                      </section>
                      </Fragment>
                    );
                  })}
                </div>
              </div>
              <p className="absolute bottom-[18mm] left-0 right-0 z-[1] text-center text-[10pt]">Page {pageIndex + 1} of {pages.length}</p>
            </article>
          ))}
        </div>
      </div>
      <Modal
        isOpen={Boolean(removeRow)}
        onClose={() => setRemoveRow(null)}
        title="Remove this row?"
        size="sm"
        actions={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setRemoveRow(null)}>Cancel</Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => {
                if (removeRow) act({ ...document, rows: document.rows.filter((entry) => entry.id !== removeRow.id) });
                setRemoveRow(null);
              }}
            >
              Remove
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">{plainText(removeRow?.description).slice(0, 80) || 'This row'} will be removed from the proforma.</p>
      </Modal>
      {editor.pictureChrome}
    </div>
  );
}
