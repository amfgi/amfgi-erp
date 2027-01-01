'use client';

import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Link2, MoreVertical, Paintbrush, Pencil, Save, Trash2, X } from 'lucide-react';
import toast from 'react-hot-toast';

import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/shadcn/button';
import { DocumentDateField, Field } from '@/components/documents/editor/fields';
import { PAGE_INNER_MM } from '@/components/documents/editor/pagination';
import { RichText } from '@/components/documents/editor/RichText';
import { useSheetEditor } from '@/components/documents/editor/useSheetEditor';
import { useLpoSavedTerms } from '@/components/stock/useLpoSavedTerms';
import { formatVatPercent } from '@/lib/accounting/vatRate';
import { padImageUrl, plainText } from '@/lib/sales/quotationDocument';
import { tradeUom } from '@/lib/materials/materialUnits';
import type { MaterialSelectItem } from '@/lib/stock/pagedSelectSearch';
import { convertLineQuantity, convertLineUnitCost, defaultDisplayUnitCost } from '@/lib/stock/uomLineDisplay';
import {
  LPO_OPTIONAL_COLUMNS,
  LPO_REQUIRED_COLUMNS,
  LPO_ROW_SHADES,
  emptyLpoInfoRow,
  emptyLpoRow,
  emptyLpoSection,
  filsText,
  lpoAmountWords,
  lpoColumnWidths,
  lpoCustomColumn,
  lpoFixedColumn,
  lpoHasColumn,
  lpoRowMoney,
  lpoTotals,
  changeLpoRate,
  linkLpoMaterial,
  richLines,
  unlinkLpoMaterial,
  syncLpoWords,
  type LpoColumn,
  type LpoColumnKind,
  type LpoDocument,
  type LpoInfoRow,
  type LpoRow,
} from '@/lib/stock/lpoDocument';
import { documentCode, documentDecimals } from '@/lib/money/documentCurrency';
import type { Material } from '@/store/hooks';

const OPTIONAL_LABELS: Record<(typeof LPO_OPTIONAL_COLUMNS)[number], string> = {
  sl: 'SL',
  unit: 'U/M',
  vatPercent: 'VAT %',
  vatAmount: 'VAT amount',
};

const CELL = 'border border-black px-1.5 py-0.5';
const LABEL_CELL = `${CELL} bg-[#f1f5f9] text-center text-[9pt]`;

/** Printed LPO dates use slashes, as the paper form does. */
function slashDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : value;
}

/** Empty optional parts stay visible while editing and drop out of print and PDF. */
function ifFilled(isFilled: boolean) {
  return isFilled ? '' : 'sheet-if-filled';
}

function filled(value: string | null | undefined) {
  return plainText(value).length > 0 || /<img\b/i.test(String(value ?? ''));
}

function rowHasContent(row: LpoRow) {
  return filled(row.description) || Boolean(row.materialId || row.quantity.trim() || row.unitPrice.trim())
    || Object.values(row.extras).some((value) => filled(value));
}

function rateText(value: string, places: number) {
  const number = Number(value.replace(/,/g, ''));
  if (!value.trim() || !Number.isFinite(number)) return value;
  const decimals = Math.min(4, Math.max(places, (value.split('.')[1] ?? '').replace(/0+$/, '').length));
  return number.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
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

function rowHeightStyle(mm: number | undefined): CSSProperties | undefined {
  return mm ? { height: `${mm}mm` } : undefined;
}

/** Drag a row's bottom edge to set its height; double-click goes back to auto. */
function startRowResize(
  event: ReactPointerEvent<HTMLElement>,
  document: LpoDocument,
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

function startColumnResize(
  event: ReactPointerEvent<HTMLElement>,
  document: LpoDocument,
  key: string,
  nextKey: string,
  onChange: (widths: Record<string, number>) => void,
) {
  event.preventDefault();
  event.stopPropagation();
  const table = event.currentTarget.closest('table');
  const tableWidth = table?.getBoundingClientRect().width || 1;
  const startX = event.clientX;
  const start = lpoColumnWidths(document);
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

function materialUnitOptions(material: Material) {
  return [
    { value: '', label: material.unit },
    ...(material.materialUoms ?? []).filter((uom) => !uom.isBase).map((uom) => ({ value: uom.id, label: uom.unitName })),
  ];
}

/** A blank rate stays blank: the material's own price would be in the default currency, not the sheet's. */
function convertedRate(price: string, material: Material, fromUomId: string, toUomId: string) {
  return price.trim() ? convertLineUnitCost(price, material, fromUomId, toUomId) : price;
}

export type LpoSheetMaterialTools = {
  materials: Record<string, Material>;
  searchMaterials: (query: string) => Promise<MaterialSelectItem[]>;
  resolveMaterialById: (id: string) => Promise<MaterialSelectItem | null>;
  onMaterialSeen: (material: Material) => void;
  canCreateMaterial?: boolean;
  onRequestCreateMaterial?: (rowId: string, name: string) => void;
};

export function LpoSheet({
  document,
  onChange,
  readOnly = false,
  lpoNumber,
  letterheadUrl,
  vatHundredths,
  badge,
  tools,
}: {
  document: LpoDocument;
  onChange?: (document: LpoDocument) => void;
  readOnly?: boolean;
  lpoNumber: string;
  letterheadUrl?: string | null;
  vatHundredths: number | null;
  /** A short status shown above the sheet while editing, such as "Draft". Not printed. */
  badge?: string;
  /** Material pickers for the item rows. Without them the rows only show their links. */
  tools?: LpoSheetMaterialTools;
}) {
  const [shadeRow, setShadeRow] = useState<string | null>(null);
  const [removeRow, setRemoveRow] = useState<LpoRow | null>(null);
  const savedTerms = useLpoSavedTerms(!readOnly);
  /** A saved terms card asking "Add this terms row?" in a small bubble under it. */
  const [confirmSaved, setConfirmSaved] = useState<string | null>(null);
  const [menuSaved, setMenuSaved] = useState<string | null>(null);
  const [savingTerms, setSavingTerms] = useState<{ label: string; value: string } | null>(null);
  const [renamingTerms, setRenamingTerms] = useState<{ id: string; name: string } | null>(null);
  const [deletingTerms, setDeletingTerms] = useState<{ id: string; name: string } | null>(null);
  const [termsName, setTermsName] = useState('');
  const [termsBusy, setTermsBusy] = useState(false);
  useEffect(() => {
    if (!menuSaved) return;
    const close = (event: Event) => {
      if (!(event.target instanceof Element) || !event.target.closest(`[data-saved-menu="${menuSaved}"]`)) setMenuSaved(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuSaved(null);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', escape);
    };
  }, [menuSaved]);
  const [suggest, setSuggest] = useState<{ rowId: string; query: string; items: MaterialSelectItem[]; index: number; left: number; top: number; width: number } | null>(null);
  const searchTimer = useRef<number | null>(null);
  const searchSeq = useRef(0);
  const totals = lpoTotals(document, vatHundredths);
  const code = documentCode(document);
  const decimals = documentDecimals(document);
  const vatPercentText = vatHundredths == null ? '' : `${formatVatPercent(vatHundredths)}%`;
  const showSign = document.showSign;
  // A row with nothing in it is only a place to type; it stays off the PDF.
  const shownRows = useMemo(() => (readOnly ? document.rows.filter(rowHasContent) : document.rows), [document.rows, readOnly]);
  const blockIds = useMemo(() => [
    'header',
    'items',
    ...shownRows.slice(1).map((row) => `row:${row.id}`),
    ...(readOnly ? [] : ['items-tools']),
    'totals',
    ...document.sections.map((section) => section.id),
    ...(showSign ? ['sign'] : []),
  ], [document.sections, readOnly, shownRows, showSign]);

  const editor = useSheetEditor<LpoDocument>({
    document,
    onChange,
    readOnly,
    blockIds,
    normalize: (next) => syncLpoWords(next, vatHundredths),
    layoutKey: `${lpoNumber}|${vatHundredths}`,
  });
  const { sheetRef, pages, edit, act } = editor;
  const pad = padImageUrl(letterheadUrl);
  const widths = lpoColumnWidths(document);

  // Linked rows need their material's units for the U/M list.
  const linkedIds = document.rows.map((row) => row.materialId).filter(Boolean).join(',');
  useEffect(() => {
    if (readOnly || !tools) return;
    for (const id of new Set(linkedIds.split(',').filter(Boolean))) {
      if (tools.materials[id]) continue;
      tools.resolveMaterialById(id).then((item) => {
        if (item) tools.onMaterialSeen(item.material);
      }).catch(() => undefined);
    }
  }, [linkedIds, readOnly, tools]);

  // The suggestion list closes on a click elsewhere and follows its cell when the page scrolls.
  const suggestRow = suggest?.rowId ?? '';
  useEffect(() => {
    if (!suggestRow) return;
    const close = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('[data-lpo-suggest]')) return;
      setSuggest(null);
    };
    const follow = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('[data-lpo-suggest]')) return;
      const box = [...(sheetRef.current?.querySelectorAll<HTMLElement>(`[data-lpo-description="${suggestRow}"]`) ?? [])].find((node) => !node.closest('[inert]'));
      if (!box) {
        setSuggest(null);
        return;
      }
      const rect = box.getBoundingClientRect();
      setSuggest((current) => (current && current.rowId === suggestRow ? { ...current, left: rect.left, top: rect.bottom + 2 } : current));
    };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('scroll', follow, true);
    window.addEventListener('resize', follow);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('scroll', follow, true);
      window.removeEventListener('resize', follow);
    };
  }, [sheetRef, suggestRow]);

  useEffect(() => () => {
    if (searchTimer.current) window.clearTimeout(searchTimer.current);
  }, []);

  function setRow(rowId: string, patch: Partial<LpoRow>, key: string) {
    edit({ ...document, rows: document.rows.map((row) => (row.id === rowId ? { ...row, ...patch } : row)) }, `${key}:${rowId}`);
  }

  /** Links the row to a material from the suggestions. */
  function pickMaterial(rowId: string, material: Material) {
    tools?.onMaterialSeen(material);
    setSuggest(null);
    const buying = tradeUom(material, 'buying');
    act(linkLpoMaterial(editor.documentRef.current, rowId, {
      id: material.id,
      name: material.name,
      unit: buying?.unitName ?? material.unit,
      quantityUomId: buying?.id,
      warehouseId: material.warehouseId,
      unitPrice: defaultDisplayUnitCost(material, buying?.id ?? ''),
    }));
    // Typing goes on after the name, so the size or brand can follow on the next line.
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
      const field = [...(sheetRef.current?.querySelectorAll<HTMLElement>(`[data-lpo-description="${rowId}"] [contenteditable="true"]`) ?? [])]
        .find((node) => !node.closest('[inert]'));
      if (!field) return;
      field.focus();
      const range = window.document.createRange();
      range.selectNodeContents(field);
      range.collapse(false);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }));
  }

  /** Typing the first line of an unlinked row looks the material up, like a search box. */
  function lookUp(row: LpoRow, html: string) {
    if (!tools || row.materialId) return;
    if (searchTimer.current) window.clearTimeout(searchTimer.current);
    const query = (richLines(html)[0] ?? '').trim();
    const field = window.getSelection()?.anchorNode;
    const box = (field instanceof Element ? field : field?.parentElement)?.closest('[data-lpo-description]');
    if (query.length < 2 || !box) {
      setSuggest(null);
      return;
    }
    const ask = ++searchSeq.current;
    searchTimer.current = window.setTimeout(() => {
      tools.searchMaterials(query).then((found) => {
        if (ask !== searchSeq.current) return;
        const rect = box.getBoundingClientRect();
        setSuggest({ rowId: row.id, query, items: found.slice(0, 8), index: 0, left: rect.left, top: rect.bottom + 2, width: Math.max(rect.width, 260) });
      }).catch(() => undefined);
    }, 250);
  }

  function suggestKeys(event: ReactKeyboardEvent<HTMLElement>, rowId: string) {
    if (!suggest || suggest.rowId !== rowId) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      setSuggest(null);
      return;
    }
    if (!suggest.items.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setSuggest({ ...suggest, index: (suggest.index + step + suggest.items.length) % suggest.items.length });
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      pickMaterial(rowId, suggest.items[suggest.index].material);
    }
  }

  function chooseUnit(row: LpoRow, uomId: string) {
    const material = tools?.materials[row.materialId];
    if (!material) return;
    const option = materialUnitOptions(material).find((entry) => entry.value === uomId);
    act({
      ...document,
      rows: document.rows.map((entry) => (entry.id === row.id ? {
        ...changeLpoRate(entry, document, (price) => convertedRate(price, material, entry.quantityUomId, uomId)),
        quantityUomId: uomId,
        unit: option?.label ?? entry.unit,
        quantity: convertLineQuantity(entry.quantity, material, entry.quantityUomId, uomId),
      } : entry)),
    });
  }

  /** Resize handles on a cell: the right edge sets the column width, the bottom edge the row height. */
  function cellEdges(rowKey: string, column: LpoColumn, next: LpoColumn | undefined) {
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

  function addColumn(kind: LpoColumnKind) {
    if (kind === 'custom') {
      if (document.columns.filter((column) => column.kind === 'custom').length >= 4) return;
      const column = lpoCustomColumn();
      const at = document.columns.findIndex((entry) => entry.kind === 'unitPrice');
      const columns = [...document.columns];
      columns.splice(at < 0 ? columns.length - 1 : at, 0, column);
      act({ ...document, columns, rows: document.rows.map((row) => ({ ...row, extras: { ...row.extras, [column.id]: '' } })) });
      return;
    }
    if (lpoHasColumn(document, kind)) return;
    const column = lpoFixedColumn(kind);
    const columns = [...document.columns];
    const after = (target: LpoColumnKind) => columns.findIndex((entry) => entry.kind === target) + 1;
    if (kind === 'sl') columns.unshift(column);
    else if (kind === 'unit') columns.splice(Math.max(0, after('description')), 0, column);
    else if (kind === 'vatPercent') columns.splice(Math.max(0, after('unitPrice')), 0, column);
    else columns.splice(Math.max(0, columns.findIndex((entry) => entry.kind === 'total')), 0, column);
    act({ ...document, columns });
  }

  function removeColumn(column: LpoColumn) {
    if (LPO_REQUIRED_COLUMNS.includes(column.kind)) return;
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
    if (row.materialId || lpoRowMoney(row, false, null)) {
      serial += 1;
      serials.set(row.id, serial);
    }
  }

  /** Edit-only line under the description: which material the row is linked to, or a hint to link one. */
  function rowLinks(row: LpoRow) {
    if (readOnly) return null;
    if (row.materialId) {
      return (
        <span className="quotation-edit-only mt-0.5 flex items-center gap-1 font-sans text-[7.5pt] text-blue-700">
          <Link2 className="size-3 shrink-0" />
          <span className="min-w-0 truncate">{row.materialName || 'Linked material'}</span>
          {tools ? (
            <button type="button" className="shrink-0 text-slate-500 underline hover:text-slate-800" onClick={() => act(unlinkLpoMaterial(document, row.id))}>Unlink</button>
          ) : null}
        </span>
      );
    }
    if (!tools || !(filled(row.description) || row.quantity.trim() || row.unitPrice.trim())) return null;
    return (
      <span className="quotation-edit-only mt-0.5 block font-sans text-[7.5pt] text-red-600">
        Not linked. Type the name and pick the material from the list.
      </span>
    );
  }

  function cell(row: LpoRow, column: LpoColumn) {
    const money = lpoRowMoney(row, document.includeVat, vatHundredths, decimals);
    if (column.kind === 'sl') return <span className="block text-center">{serials.get(row.id) ?? ''}</span>;
    if (column.kind === 'description') {
      return (
        <>
          <div data-lpo-description={row.id} onKeyDownCapture={(event) => suggestKeys(event, row.id)}>
            <RichText
              value={row.description}
              readOnly={readOnly}
              onChange={(description) => {
                setRow(row.id, { description }, 'description');
                lookUp(row, description);
              }}
            />
          </div>
          {rowLinks(row)}
        </>
      );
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
      const material = tools?.materials[row.materialId];
      if (readOnly) return <span className="block text-center">{row.unit}</span>;
      if (material) {
        return (
          <select value={row.quantityUomId} aria-label="Unit" className="w-full bg-transparent text-center outline-none" onChange={(event) => chooseUnit(row, event.target.value)}>
            {materialUnitOptions(material).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        );
      }
      return (
        <input
          value={row.unit}
          maxLength={20}
          aria-label="Unit"
          disabled={Boolean(row.materialId)}
          className="w-full bg-transparent text-center outline-none"
          onChange={(event) => setRow(row.id, { unit: event.target.value }, 'unit')}
        />
      );
    }
    if (column.kind === 'vatPercent') return <span className="block text-center">{money && document.includeVat ? vatPercentText : ''}</span>;
    if (column.kind === 'vatAmount') return <span className="block whitespace-nowrap text-right tabular-nums">{money && document.includeVat ? filsText(money.vatFils, decimals) : ''}</span>;
    if (column.kind === 'total') return <span className="block whitespace-nowrap text-right tabular-nums">{money ? filsText(money.totalFils, decimals) : ''}</span>;
    const key = column.kind as 'quantity' | 'unitPrice';
    if (readOnly) {
      return <span className={`block whitespace-nowrap tabular-nums ${key === 'unitPrice' ? 'text-right' : 'text-center'}`}>{key === 'unitPrice' && money ? rateText(row.unitPrice, decimals) : row[key]}</span>;
    }
    return (
      <input
        value={row[key]}
        inputMode="decimal"
        aria-label={column.name}
        className={`w-full min-w-0 bg-transparent tabular-nums outline-none ${key === 'unitPrice' ? 'text-right' : 'text-center'}`}
        onChange={(event) => setRow(row.id, { [key]: event.target.value } as Partial<LpoRow>, key)}
      />
    );
  }

  function openSaveTerms(row: LpoInfoRow) {
    if (!plainText(row.label) && !plainText(row.value)) {
      toast.error('Write the label or the value before saving');
      return;
    }
    setTermsName(plainText(row.label).slice(0, 80));
    setSavingTerms({ label: row.label, value: row.value });
  }

  function closeTermsModal() {
    setSavingTerms(null);
    setRenamingTerms(null);
    setDeletingTerms(null);
  }

  async function runTermsAction() {
    if (termsBusy) return;
    setTermsBusy(true);
    try {
      if (savingTerms) {
        await savedTerms.save(termsName, savingTerms);
        toast.success('Terms saved');
      } else if (renamingTerms) {
        await savedTerms.rename(renamingTerms.id, termsName);
        toast.success('Saved terms renamed');
      } else if (deletingTerms) {
        await savedTerms.remove(deletingTerms.id);
        toast.success('Saved terms deleted');
      }
      closeTermsModal();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong');
    } finally {
      setTermsBusy(false);
    }
  }

  /** The company's saved terms rows, under "+ Terms row". A click asks in a small bubble, then adds the row. */
  function renderSavedTerms() {
    if (!savedTerms.terms.length) return null;
    return (
      <div className="border-t border-border pt-2">
        <p className="text-[11px] font-semibold text-muted-foreground">Saved terms</p>
        <div className="mt-1 flex flex-col gap-1">
          {savedTerms.terms.map((saved) => (
            <div key={saved.id}>
              <div
                role="button"
                tabIndex={0}
                title={`Add ${saved.name} to the sheet`}
                className={`flex cursor-pointer items-center gap-1 rounded-md border px-2 py-1.5 hover:bg-muted ${confirmSaved === saved.id ? 'border-primary bg-muted' : 'border-border'}`}
                onClick={() => setConfirmSaved((open) => (open === saved.id ? null : saved.id))}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    setConfirmSaved((open) => (open === saved.id ? null : saved.id));
                  }
                  if (event.key === 'Escape') setConfirmSaved(null);
                }}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium" title={saved.name}>{saved.name}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">{plainText(saved.value)}</span>
                </span>
                <span data-saved-menu={saved.id} className="relative">
                  <button
                    type="button"
                    aria-label={`More for ${saved.name}`}
                    aria-expanded={menuSaved === saved.id}
                    title="More"
                    className="inline-flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-background hover:text-foreground"
                    onClick={(event) => { event.stopPropagation(); setConfirmSaved(null); setMenuSaved((open) => (open === saved.id ? null : saved.id)); }}
                    onKeyDown={(event) => event.stopPropagation()}
                  >
                    <MoreVertical className="size-3.5" />
                  </button>
                  {menuSaved === saved.id ? (
                    // A small menu by the button, not a dialog over the page.
                    <span role="menu" ref={(node) => node?.scrollIntoView({ block: 'nearest' })} className="absolute right-0 top-6 z-40 flex w-36 flex-col rounded-md border border-border bg-popover py-1 text-xs shadow-md" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
                      <button type="button" role="menuitem" className="flex items-center gap-2 px-2 py-1.5 text-left hover:bg-muted" onClick={() => { setMenuSaved(null); setTermsName(saved.name); setRenamingTerms({ id: saved.id, name: saved.name }); }}>
                        <Pencil className="size-3.5" />Edit name
                      </button>
                      <button type="button" role="menuitem" className="flex items-center gap-2 px-2 py-1.5 text-left text-destructive hover:bg-muted" onClick={() => { setMenuSaved(null); setDeletingTerms({ id: saved.id, name: saved.name }); }}>
                        <Trash2 className="size-3.5" />Delete
                      </button>
                    </span>
                  ) : null}
                </span>
              </div>
              {confirmSaved === saved.id ? (
                // A small bubble under the card, not a dialog over the page.
                <div role="group" aria-label={`Add ${saved.name}?`} ref={(node) => node?.scrollIntoView({ block: 'nearest' })} className="relative mt-1.5 rounded-md border border-border bg-popover px-2 py-1.5 text-xs shadow-md">
                  <span aria-hidden className="absolute -top-[5px] left-4 size-2 rotate-45 border-l border-t border-border bg-popover" />
                  <p>Add this terms row to the sheet?</p>
                  <div className="mt-1.5 flex justify-end gap-1">
                    <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => setConfirmSaved(null)}>Cancel</Button>
                    <Button
                      type="button"
                      size="sm"
                      className="h-6 px-2 text-xs"
                      autoFocus
                      onClick={() => {
                        act({ ...document, terms: [...document.terms, { ...emptyLpoInfoRow(), label: saved.label, value: saved.value }] });
                        setConfirmSaved(null);
                      }}
                    >
                      OK
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      </div>
    );
  }

  function pairRow(list: 'infoRows' | 'terms', row: LpoInfoRow, labelClass: string, valueColSpan = 1) {
    if (readOnly && !filled(row.value)) return null;
    const setList = (next: LpoInfoRow[]) => ({ ...document, [list]: next });
    return (
      <tr key={row.id} className={ifFilled(filled(row.value))}>
        <td className={labelClass}>
          <RichText value={row.label} readOnly={readOnly} onChange={(label) => edit(setList(document[list].map((entry) => (entry.id === row.id ? { ...entry, label } : entry))), `${list}-label:${row.id}`)} />
        </td>
        <td className={`${CELL} relative`} colSpan={valueColSpan}>
          <span className="flex items-start gap-1">
            <RichText value={row.value} readOnly={readOnly} className="min-w-0 flex-1" onChange={(value) => edit(setList(document[list].map((entry) => (entry.id === row.id ? { ...entry, value } : entry))), `${list}-value:${row.id}`)} />
            {readOnly || list !== 'terms' ? null : (
              <button
                type="button"
                aria-label="Save for later"
                title="Save for later"
                className="quotation-edit-only inline-flex size-5 shrink-0 items-center justify-center rounded text-[#64748b] hover:bg-[#e8eef5] hover:text-[#111111]"
                onClick={() => openSaveTerms(row)}
              >
                <Save className="size-3" />
              </button>
            )}
            {readOnly ? null : <RemoveButton label="Remove row" onClick={() => act(setList(document[list].filter((entry) => entry.id !== row.id)))} />}
          </span>
        </td>
      </tr>
    );
  }

  function renderHeader() {
    const showExpected = !readOnly || Boolean(document.expectedDate);
    return (
      <div className="text-[9.5pt] leading-snug">
        <RichText
          value={document.title}
          readOnly={readOnly}
          className="quotation-doc-title text-center text-[17pt] font-bold underline"
          style={{ fontSize: '17pt', fontWeight: 700 }}
          onChange={(title) => edit({ ...document, title }, 'title')}
        />
        <div className="mt-2 flex justify-end">
          <table className="w-[100mm] border-collapse">
            <colgroup><col style={{ width: '22%' }} /><col style={{ width: '28%' }} /><col style={{ width: '22%' }} /><col style={{ width: '28%' }} /></colgroup>
            <tbody>
              <tr>
                <td className={LABEL_CELL}>LPO Date</td>
                <td className={`${CELL} text-center`}>{readOnly ? slashDate(document.date) : <DocumentDateField value={document.date} onChange={(date) => edit({ ...document, date }, 'date')} />}</td>
                <td className={LABEL_CELL}>P.O. No.</td>
                <td className={`${CELL} text-center font-bold`}>{lpoNumber}</td>
              </tr>
              {showExpected ? (
                <tr className={ifFilled(Boolean(document.expectedDate))}>
                  <td className={LABEL_CELL}>Expected</td>
                  <td className={`${CELL} text-left`} colSpan={3}>
                    {readOnly ? slashDate(document.expectedDate) : (
                      <span className="flex items-center justify-start gap-1">
                        <DocumentDateField value={document.expectedDate} onChange={(expectedDate) => edit({ ...document, expectedDate }, 'expected')} />
                        {document.expectedDate ? <RemoveButton label="Clear expected date" onClick={() => act({ ...document, expectedDate: '' })} /> : null}
                      </span>
                    )}
                  </td>
                </tr>
              ) : null}
              {document.infoRows.map((row) => pairRow('infoRows', row, LABEL_CELL, 3))}
            </tbody>
          </table>
        </div>
        {readOnly ? null : (
          <div className="quotation-edit-only flex justify-end">
            <button type="button" className="text-[10px] text-slate-500" onClick={() => act({ ...document, infoRows: [...document.infoRows, emptyLpoInfoRow('Quote Ref')] })}>Add info row</button>
          </div>
        )}
        <div className="mt-2 grid grid-cols-2 gap-[7mm]">
          <div className="flex flex-col">
            <div className={`${CELL} border-b-0 bg-[#f1f5f9] text-[9pt]`}>Supplier</div>
            <div className={`${CELL} min-h-[26mm] flex-1`}>
              <RichText value={document.supplier.name} readOnly={readOnly} onChange={(name) => edit({ ...document, supplier: { ...document.supplier, name } }, 'supplier-name')} />
              {readOnly && !filled(document.supplier.address) ? null : <div className={ifFilled(filled(document.supplier.address))}><RichText value={document.supplier.address} readOnly={readOnly} onChange={(address) => edit({ ...document, supplier: { ...document.supplier, address } }, 'supplier-address')} /></div>}
              {readOnly && !filled(document.supplier.contact) ? null : <div className={ifFilled(filled(document.supplier.contact))}><RichText value={document.supplier.contact} readOnly={readOnly} onChange={(contact) => edit({ ...document, supplier: { ...document.supplier, contact } }, 'supplier-contact')} /></div>}
            </div>
          </div>
          <div className="flex flex-col">
            <div className={`${CELL} border-b-0 bg-[#f1f5f9] text-[9pt]`}>Ship To</div>
            <div className={`${CELL} min-h-[26mm] flex-1`}>
              <RichText value={document.shipTo} readOnly={readOnly} className="min-h-[5mm]" onChange={(shipTo) => edit({ ...document, shipTo }, 'ship-to')} />
            </div>
          </div>
          <table className="w-full border-collapse">
            <colgroup><col style={{ width: '38%' }} /><col style={{ width: '62%' }} /></colgroup>
            <tbody>
              <tr>
                <td className={LABEL_CELL}>Supplier TRN #</td>
                <td className={`${CELL} text-center`}><RichText value={document.supplier.trn} readOnly={readOnly} onChange={(trn) => edit({ ...document, supplier: { ...document.supplier, trn } }, 'supplier-trn')} /></td>
              </tr>
            </tbody>
          </table>
          <table className="w-full border-collapse">
            <colgroup><col style={{ width: '38%' }} /><col style={{ width: '62%' }} /></colgroup>
            <tbody>
              <tr>
                <td className={LABEL_CELL}>Company VAT No.</td>
                <td className={`${CELL} text-center`}><Field value={document.companyTrn} readOnly={readOnly} className="w-full text-center" onChange={(companyTrn) => edit({ ...document, companyTrn }, 'company-trn')} /></td>
              </tr>
            </tbody>
          </table>
        </div>
        {document.terms.length ? (
          <table className="mt-2 w-full border-collapse">
            <colgroup><col style={{ width: '19%' }} /><col style={{ width: '81%' }} /></colgroup>
            <tbody>{document.terms.map((row) => pairRow('terms', row, LABEL_CELL))}</tbody>
          </table>
        ) : null}
        {readOnly ? null : (
          <button type="button" className="quotation-edit-only text-[10px] text-slate-500" onClick={() => act({ ...document, terms: [...document.terms, emptyLpoInfoRow()] })}>Add terms row</button>
        )}
      </div>
    );
  }

  function itemColgroup() {
    return <colgroup>{document.columns.map((column) => <col key={column.id} style={{ width: `${widths[column.id]}%` }} />)}</colgroup>;
  }

  function itemRow(row: LpoRow) {
    const columns = document.columns;
    const height = rowHeightStyle(document.rowHeights?.[row.id]);
    return (
      <tr key={row.id} className="group/row align-top" style={{ ...(row.shade ? { backgroundColor: row.shade } : {}), ...height }}>
        {columns.map((column, index) => (
          <td key={column.id} className="relative border-x border-black px-1 py-1" style={{ ...height, overflowWrap: 'break-word', wordBreak: 'normal' }}>
            {cell(row, column)}
            {cellEdges(row.id, column, columns[index + 1])}
            {!readOnly && index === columns.length - 1 ? (
              <span className={`quotation-edit-only absolute right-0.5 top-0.5 z-30 items-center gap-0.5 rounded border border-[#d4d4d4] shadow-sm ${shadeRow === row.id ? 'flex' : 'hidden group-hover/row:flex group-focus-within/row:flex'}`} style={{ backgroundColor: '#ffffff' }}>
                <button type="button" aria-label="Row colour" title="Row colour" className="inline-flex size-5 items-center justify-center rounded text-[#64748b] hover:bg-[#e8eef5]" onClick={() => setShadeRow((open) => (open === row.id ? null : row.id))}>
                  <Paintbrush className="size-3" />
                </button>
                <RemoveButton label="Remove row" onClick={() => (rowHasContent(row) ? setRemoveRow(row) : act({ ...document, rows: document.rows.filter((entry) => entry.id !== row.id) }))} />
                {shadeRow === row.id ? (
                  <span className="absolute right-0 top-6 z-40 flex gap-1 rounded border border-[#d4d4d4] p-1 shadow" style={{ backgroundColor: '#ffffff', color: '#111111' }}>
                    {LPO_ROW_SHADES.map((shade) => (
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
          <tr className="bg-[#f1f5f9] text-center text-[9pt] font-normal leading-tight" style={rowHeightStyle(document.rowHeights?.header)}>
            {columns.map((column, index) => (
              <th key={column.id} className="relative border border-black px-1 py-1 align-middle font-normal" style={{ ...rowHeightStyle(document.rowHeights?.header), overflowWrap: 'break-word', wordBreak: 'normal' }}>
                {readOnly ? column.name : (
                  <span className="flex flex-col items-center gap-0.5">
                    <textarea
                      value={column.name}
                      aria-label="Column name"
                      maxLength={60}
                      rows={1}
                      className="w-full resize-none overflow-hidden bg-transparent text-center leading-tight outline-none"
                      style={{ fieldSizing: 'content' } as CSSProperties}
                      onChange={(event) => edit({ ...document, columns: columns.map((entry) => (entry.id === column.id ? { ...entry, name: event.target.value.replace(/\n/g, ' ') } : entry)) }, `column:${column.id}`)}
                    />
                    <span className="quotation-edit-only flex items-center gap-0.5 text-slate-500">
                      <button type="button" aria-label="Move column left" title="Move left" disabled={index === 0} className="disabled:opacity-30" onClick={() => moveColumn(column.id, -1)}><ChevronLeft className="size-3" /></button>
                      <button type="button" aria-label="Move column right" title="Move right" disabled={index === columns.length - 1} className="disabled:opacity-30" onClick={() => moveColumn(column.id, 1)}><ChevronRight className="size-3" /></button>
                      {LPO_REQUIRED_COLUMNS.includes(column.kind) ? null : <RemoveButton label="Remove column" onClick={() => removeColumn(column)} />}
                    </span>
                  </span>
                )}
                {cellEdges('header', column, columns[index + 1])}
              </th>
            ))}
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
      <div className="quotation-edit-only flex flex-wrap gap-3 pt-1 text-xs text-slate-600">
        <button type="button" className="cursor-pointer" onClick={() => act({ ...document, rows: [...document.rows, emptyLpoRow()] })}>Add item row</button>
        {document.columns.filter((column) => column.kind === 'custom').length < 4 ? (
          <button type="button" className="cursor-pointer" onClick={() => addColumn('custom')}>Add column</button>
        ) : null}
      </div>
    );
  }

  function renderTotals() {
    // An LPO saved before the sheet existed has no words yet; show the automatic ones.
    const words = document.amountWordsCustomized ? document.amountWords : lpoAmountWords(totals.totalFils, code);
    const row = (key: string, label: ReactNode, amount: string, big = false) => (
      <tr key={key}>
        <td className={`${CELL} py-1 font-bold ${big ? 'text-[13pt]' : 'text-[11pt]'}`}>{label}</td>
        <td className={`${CELL} whitespace-nowrap py-1 text-right tabular-nums ${big ? 'font-bold' : ''}`}>{code} {amount}</td>
      </tr>
    );
    return (
      <div className="text-[9.5pt]">
        <div className="flex justify-end">
          <table className="sheet-joined w-[40%] border-collapse">
            <colgroup><col style={{ width: '48%' }} /><col style={{ width: '52%' }} /></colgroup>
            <tbody>
              {row('subtotal', 'Subtotal', filsText(totals.subtotalFils, decimals))}
              {document.includeVat ? row('vat', 'VAT Total', filsText(totals.vatFils, decimals)) : null}
              {row('total', 'Total', filsText(totals.totalFils, decimals), true)}
            </tbody>
          </table>
        </div>
        {readOnly && !filled(words) ? null : (
          <div className={`mt-2 flex items-start gap-1 border border-black px-2 py-1 ${ifFilled(filled(words))}`}>
            <span className="shrink-0 font-bold">Amount in words:</span>
            <RichText value={words} readOnly={readOnly} className="min-w-0 flex-1" onChange={(amountWords) => edit({ ...document, amountWords, amountWordsCustomized: true }, 'words')} />
            {!readOnly && document.amountWordsCustomized ? (
              <button type="button" className="quotation-edit-only shrink-0 rounded border border-slate-400 px-1 text-[10px]" onClick={() => act({ ...document, amountWordsCustomized: false, amountWords: lpoAmountWords(totals.totalFils, code) })}>Auto</button>
            ) : null}
          </div>
        )}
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
          <RichText value={section.name} readOnly={readOnly} className="min-w-0 flex-1 text-[10pt] font-bold" onChange={(name) => edit({ ...document, sections: document.sections.map((entry) => (entry.id === section.id ? { ...entry, name } : entry)) }, `section-name:${section.id}`)} />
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
      <div className="grid grid-cols-2 items-end gap-16 px-[4mm] pt-4 text-[9.5pt]">
        <div className="text-center">
          {document.showSign ? (
            <>
              <RichText value={document.preparedBy} readOnly={readOnly} className="min-h-[12mm] text-center" onChange={(preparedBy) => edit({ ...document, preparedBy }, 'prepared')} />
              <div className="border-t border-black pt-0.5">Prepared By</div>
            </>
          ) : null}
        </div>
        <div className="text-center">
          <div className="h-[12mm]" />
          {document.showSign ? <div className="border-t border-black pt-0.5">Approved By</div> : null}
        </div>
      </div>
    );
  }

  function renderBlock(id: string) {
    if (id === 'items') return renderItems();
    if (id === 'items-tools') return renderItemTools();
    if (id.startsWith('row:')) return renderItemRow(id.slice(4));
    if (id === 'totals') return renderTotals();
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
                {LPO_OPTIONAL_COLUMNS.map((kind) => (
                  <SideToggle
                    key={kind}
                    label={`${OPTIONAL_LABELS[kind]} column`}
                    checked={lpoHasColumn(document, kind)}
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
              <div className="mt-2 flex flex-col gap-2">
                <SideButton onClick={() => act({ ...document, rows: [...document.rows, emptyLpoRow()] })} hint="Link a material on the row">+ Item row</SideButton>
                <SideButton onClick={() => addColumn('custom')} hint="A column you name yourself">+ Custom column</SideButton>
              </div>
            </div>
            <div className="rounded-lg border border-border bg-background p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Totals</p>
              <div className="mt-2">
                <SideToggle label={`Add VAT ${vatPercentText}`.trim()} checked={document.includeVat} onChange={(includeVat) => act({ ...document, includeVat })} />
              </div>
            </div>
            <div className="rounded-lg border border-border bg-background p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Add to the sheet</p>
              <div className="mt-2 flex flex-col gap-2">
                <SideButton onClick={() => act({ ...document, infoRows: [...document.infoRows, emptyLpoInfoRow('Quote Ref')] })} hint="Quote ref, job no, beside the LPO number">+ Info row</SideButton>
                <SideButton onClick={() => act({ ...document, terms: [...document.terms, emptyLpoInfoRow()] })} hint="Payment terms, delivery, warranty">+ Terms row</SideButton>
                {renderSavedTerms()}
                <SideButton onClick={() => act({ ...document, sections: [...document.sections, emptyLpoSection()] })} hint="Terms and conditions, anything">+ Custom section</SideButton>
                <SideToggle label="Prepared / Approved by" checked={document.showSign} onChange={(showSign) => act({ ...document, showSign })} />
              </div>
            </div>
          </div>
        </aside>
      )}

      <div className="min-w-0 flex-1">
        {editor.toolbar}
        {badge && !readOnly ? (
          <p className="quotation-edit-only mx-auto mt-1 w-[210mm] text-right text-xs font-semibold text-amber-700">{badge}</p>
        ) : null}
        <div className="quotation-pages flex w-full max-w-full flex-col gap-8 overflow-x-auto py-2">
          {pages.map((page, pageIndex) => (
            <article key={pageIndex} className="quotation-page quotation-pad relative mx-auto shrink-0 overflow-hidden shadow" style={{ width: '210mm', height: '297mm', maxHeight: '297mm', overflow: 'hidden', fontFamily: 'Calibri, Candara, Arial, sans-serif' }}>
              {/* eslint-disable-next-line @next/next/no-img-element -- the pad must be a plain image for the PDF capture */}
              {pad ? <img src={pad} alt="" className="pointer-events-none absolute inset-0 h-full w-full object-fill" /> : null}
              <div className="relative z-[1] h-full px-[14mm] pb-[26mm] pt-[40mm]">
                <div data-quotation-frame className="flex flex-col overflow-hidden" style={{ height: `${PAGE_INNER_MM}mm` }}>
                  {page.some((slice) => slice.id === 'header') ? <div data-break="header" className="shrink-0">{renderHeader()}</div> : null}
                  {page.filter((slice) => slice.id !== 'header').map((slice, sliceIndex) => {
                    const isFirst = slice.top === 0;
                    const pageTop = sliceIndex === 0 && !page.some((entry) => entry.id === 'header');
                    const gap = slice.id === 'items-tools' || slice.id.startsWith('row:') ? 0 : slice.id === 'totals' ? 0 : 3;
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
              <p className="absolute bottom-[18mm] right-[14mm] z-[1] text-[8.5pt] text-slate-600">Page {pageIndex + 1} of {pages.length}</p>
            </article>
          ))}
        </div>
      </div>
      <Modal
        isOpen={Boolean(savingTerms || renamingTerms || deletingTerms)}
        onClose={() => {
          if (!termsBusy) closeTermsModal();
        }}
        title={savingTerms ? 'Save terms row for later' : renamingTerms ? 'Rename saved terms' : 'Delete saved terms?'}
        size="sm"
        actions={
          <>
            <Button type="button" variant="outline" size="sm" disabled={termsBusy} onClick={closeTermsModal}>Cancel</Button>
            <Button type="button" variant={deletingTerms ? 'destructive' : 'default'} size="sm" disabled={termsBusy || (!deletingTerms && !termsName.trim())} onClick={() => void runTermsAction()}>
              {termsBusy ? 'Working…' : deletingTerms ? 'Delete' : 'Save'}
            </Button>
          </>
        }
      >
        {deletingTerms ? (
          <p className="text-sm text-muted-foreground">{deletingTerms.name} will be removed from the saved terms. LPOs that already use it keep their copy.</p>
        ) : (
          <label className="flex flex-col gap-1 text-sm text-muted-foreground">
            Name
            <input
              autoFocus
              value={termsName}
              maxLength={80}
              className="h-9 rounded-md border border-border bg-background px-2 text-sm text-foreground outline-none focus-visible:border-ring"
              onChange={(event) => setTermsName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void runTermsAction();
                }
              }}
            />
            {savingTerms ? <span className="text-xs">Saved for this company. Use it on any LPO from Add to the sheet.</span> : null}
          </label>
        )}
      </Modal>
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
        <p className="text-sm text-muted-foreground">{plainText(removeRow?.description).slice(0, 80) || removeRow?.materialName || 'This row'} will be removed from the LPO.</p>
      </Modal>
      {editor.pictureChrome}
      {suggest && !readOnly && tools ? createPortal(
        <div
          data-lpo-suggest=""
          role="listbox"
          className="fixed z-[80] max-h-72 overflow-y-auto rounded-md border border-border bg-popover py-1 text-sm text-popover-foreground shadow-lg"
          style={{ left: suggest.left, top: suggest.top, width: suggest.width }}
        >
          {suggest.items.map((item, index) => (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={index === suggest.index}
              className={`flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left ${index === suggest.index ? 'bg-muted' : 'hover:bg-muted/60'}`}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setSuggest((current) => (current ? { ...current, index } : current))}
              onClick={() => pickMaterial(suggest.rowId, item.material)}
            >
              <span className="truncate font-medium">{item.label}</span>
              <span className="shrink-0 text-[11px] text-muted-foreground">{item.searchText}</span>
            </button>
          ))}
          {suggest.items.length === 0 ? <p className="px-3 py-1.5 text-muted-foreground">No material matches &ldquo;{suggest.query}&rdquo;</p> : null}
          {tools.canCreateMaterial && tools.onRequestCreateMaterial ? (
            <button
              type="button"
              className="w-full border-t border-border px-3 py-1.5 text-left text-primary hover:bg-muted/60"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                const { rowId, query } = suggest;
                setSuggest(null);
                tools.onRequestCreateMaterial?.(rowId, query);
              }}
            >
              + Create material &ldquo;{suggest.query}&rdquo;
            </button>
          ) : null}
        </div>,
        window.document.body,
      ) : null}
    </div>
  );
}
