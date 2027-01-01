'use client';

import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Database, GripVertical, MoreVertical, Paintbrush, Pencil, Save, Square, Trash2, X } from 'lucide-react';
import toast from 'react-hot-toast';

import { InvoiceStockPanel } from '@/components/sales/InvoiceStockPanel';
import { SectionSuggest } from '@/components/sales/SectionSuggest';
import { withoutValues } from '@/components/sales/sectionLines';
import { useSheetSections } from '@/components/sales/useSheetSections';
import type { SheetSectionPlace } from '@/lib/sales/sheetSections';
import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/shadcn/button';
import { DocumentDateField } from '@/components/documents/editor/fields';
import { PAGE_INNER_MM } from '@/components/documents/editor/pagination';
import { RichText } from '@/components/documents/editor/RichText';
import { useSheetEditor } from '@/components/documents/editor/useSheetEditor';
import { formatVatPercent } from '@/lib/accounting/vatRate';
import {
  HEADER_FIELDS,
  OPTIONAL_COLUMNS,
  REQUIRED_COLUMNS,
  ROW_SHADES,
  UNIT_SUGGESTIONS,
  customColumn,
  dayText,
  deductionFils,
  emptyDeduction,
  emptyInfoBox,
  emptyInfoRow,
  emptyProformaRow,
  emptySection,
  filsInWords,
  filsText,
  fixedColumn,
  hasColumn,
  infoColumnOf,
  infoHeightMm,
  infoSplitPct,
  isHidden,
  moveInfoBox,
  keptColumnWidths,
  matchUnit,
  paperColumns,
  proformaColumnWidths,
  proformaTotals,
  readNumber,
  rowMaterialId,
  rowMoney,
  setFieldShown,
  moveSheetSection,
  pickedUnitPrice,
  withPriceSource,
  isFilledIn,
  sectionAnchor,
  sizeInfoBox,
  spaceInfoBox,
  spaceSheetSection,
  setPaymentShown,
  syncProformaWords,
  defaultNote,
  withJobItems,
  withPickedMaterial,
  withProduct,
  type ProformaColumn,
  type ProformaColumnKind,
  type ProformaDeductionRow,
  type ProformaDocument,
  type InfoBoxPlace,
  type SectionAnchor,
  type InfoColumn,
  type ProformaInfoBox,
  type ProformaJobPrefill,
  type ProformaPayment,
  type ProformaRow,
  type ProformaSection,
} from '@/lib/sales/proformaDocument';
import { documentCode, documentDecimals, documentInBase, documentRate, isForeign, priceInDocument, rateText } from '@/lib/money/documentCurrency';
import { productLabel, visibleMaterialName } from '@/lib/materials/materialNames';
import { isNonStock } from '@/lib/materials/nonStock';
import { padImageUrl, plainText } from '@/lib/sales/quotationDocument';
import { priceAfterUnitChange, tradeUom } from '@/lib/materials/materialUnits';
import { isBelowMinimum, minimumPriceIn } from '@/lib/materials/minimumPrice';
import type { MaterialSelectItem } from '@/lib/stock/pagedSelectSearch';
import type { Material } from '@/store/hooks';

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

/** On paper a row with only a Product has nothing to show. */
function rowHasContent(row: ProformaRow, paper: boolean) {
  return filled(row.description)
    || Boolean(!paper && row.product?.trim())
    || Boolean(row.unit.trim() || row.quantity.trim() || row.unitPrice.trim())
    || Object.values(row.extras).some((value) => filled(value));
}

/** Room the suggestion list can need, in px (its max-h-72 and the gap). */
const SUGGEST_HEIGHT = 292;

/** The list opens under its box, or above it when the window ends too soon below. */
function suggestPlace(box: HTMLElement) {
  const rect = box.getBoundingClientRect();
  const width = Math.max(rect.width, 380);
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
  const above = window.innerHeight - rect.bottom < SUGGEST_HEIGHT && rect.top > window.innerHeight - rect.bottom;
  return above
    ? { left, width, top: undefined, bottom: window.innerHeight - rect.top + 2 }
    : { left, width, top: rect.bottom + 2, bottom: undefined };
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
    onChange(keptColumnWidths({ ...start, [key]: current, [nextKey]: neighbor }));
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
  paper = false,
  proformaNumber,
  invoiceNumber,
  letterheadUrl,
  vatHundredths,
  companyName,
  jobPayments = [],
  jobItems = [],
  searchMaterials,
  resolveMaterialById,
  units,
  stock,
  customerId = '',
  documentId,
}: {
  document: ProformaDocument;
  onChange?: (document: ProformaDocument) => void;
  readOnly?: boolean;
  /** True while the PDF is taken: the Product column is left out. */
  paper?: boolean;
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
  /** Material list search for the Product column, like a search box. */
  searchMaterials?: (query: string) => Promise<MaterialSelectItem[]>;
  /** Finds a row's material, so its sale price can follow a changed unit. */
  resolveMaterialById?: (id: string) => Promise<MaterialSelectItem | null>;
  /** The system's units. A typed unit is saved as the system writes it, and only when the system has it. */
  units?: string[];
  /** Set on an invoice: shows which items posting takes out of stock. */
  stock?: { jobIds: string[]; invoiceId?: string };
  /** The chosen customer, whose earlier values a saved section offers while typing. */
  customerId?: string;
  /** The saved proforma or invoice being edited. */
  documentId?: string;
}) {
  const [shadeRow, setShadeRow] = useState<string | null>(null);
  const [removeRow, setRemoveRow] = useState<ProformaRow | null>(null);
  const [suggest, setSuggest] = useState<{ rowId: string; query: string; items: MaterialSelectItem[]; index: number; left: number; top?: number; bottom?: number; width: number } | null>(null);
  /** Units typed that the system does not have, by row. They stay in the box with a warning and are not saved. */
  const [unitDrafts, setUnitDrafts] = useState<Record<string, string>>({});
  const searchTimer = useRef<number | null>(null);
  const searchSeq = useRef(0);
  /** Unit prices filled in from a material's sale price, by row. */
  const filledPrice = useRef<Record<string, string>>({});
  /** The materials on the rows, for their unit prices and minimum prices. */
  const [seenMaterials, setSeenMaterials] = useState<Record<string, Material>>({});
  const askedMaterials = useRef(new Set<string>());
  const linkedMaterials = readOnly ? '' : [...new Set(document.rows.flatMap((row) => row.materialId ?? []))].join(',');
  useEffect(() => {
    if (!resolveMaterialById || !linkedMaterials) return;
    for (const id of linkedMaterials.split(',')) {
      if (askedMaterials.current.has(id)) continue;
      askedMaterials.current.add(id);
      void resolveMaterialById(id).then((item) => {
        if (item) setSeenMaterials((seen) => ({ ...seen, [id]: item.material }));
        else askedMaterials.current.delete(id);
      }).catch(() => askedMaterials.current.delete(id));
    }
  }, [linkedMaterials, resolveMaterialById]);
  const savedSections = useSheetSections(!readOnly);
  /** A section or Info box being saved for later, waiting for its name. */
  const [saving, setSaving] = useState<{ title: string; body: string; place: SheetSectionPlace; boxId?: string } | null>(null);
  /** True while a suggested value goes into a section, so undo takes back only the pick. */
  const pickingValue = useRef(false);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);
  // The saved section whose small "add it?" bubble is open under its card.
  const [confirmSaved, setConfirmSaved] = useState<string | null>(null);
  // The saved section whose 3-dot menu is open.
  const [menuSaved, setMenuSaved] = useState<string | null>(null);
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
  const [sectionName, setSectionName] = useState('');
  const [sectionBusy, setSectionBusy] = useState(false);
  /** The custom section being dragged in the info table, shown lifted while it moves. */
  const [draggingBox, setDraggingBox] = useState<string | null>(null);
  const totals = proformaTotals(document, vatHundredths);
  const code = documentCode(document);
  const decimals = documentDecimals(document);
  const amountText = (minor: number) => filsText(minor, decimals);
  const usePercent = hasColumn(document, 'percent');
  const vatLabel = vatHundredths == null ? 'VAT' : `${formatVatPercent(vatHundredths)}% VAT`;
  // Older proformas kept a separate Notes block; it shows only while it still has text.
  const showNotes = filled(document.notes);
  const showSign = document.showReceiver || document.showStamp;
  // A row with nothing in it is only a place to type; it stays off the PDF.
  const shownRows = useMemo(() => (readOnly ? document.rows.filter((row) => rowHasContent(row, paper)) : document.rows), [document.rows, paper, readOnly]);
  // Custom sections sit after the part of the sheet they follow, in their own order, like paragraphs.
  const blockIds = useMemo(() => {
    const at = (anchor: SectionAnchor) => document.sections.filter((section) => sectionAnchor(section) === anchor).map((section) => section.id);
    return [
      'header',
      ...at('header'),
      'items',
      ...shownRows.slice(1).map((row) => `row:${row.id}`),
      ...(readOnly ? [] : ['items-tools']),
      ...at('items'),
      'totals',
      ...at('totals'),
      ...(showNotes ? ['notes'] : []),
      ...at('end'),
      ...(showSign ? ['sign'] : []),
    ];
  }, [document.sections, readOnly, shownRows, showNotes, showSign]);
  const sectionIds = useMemo(() => new Set(document.sections.map((section) => section.id)), [document.sections]);

  const editor = useSheetEditor<ProformaDocument>({
    document,
    onChange,
    readOnly,
    blockIds,
    normalize: (next) => syncProformaWords(next, vatHundredths),
    layoutKey: `${proformaNumber}|${vatHundredths}|${paper}`,
  });
  const { sheetRef, pages, edit, act } = editor;

  // The suggestion list closes on a click elsewhere and follows its cell when the page scrolls.
  const suggestRow = suggest?.rowId ?? '';
  useEffect(() => {
    if (!suggestRow) return;
    const close = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('[data-proforma-suggest]')) return;
      setSuggest(null);
    };
    const follow = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('[data-proforma-suggest]')) return;
      const box = [...(sheetRef.current?.querySelectorAll<HTMLElement>(`[data-proforma-product="${suggestRow}"]`) ?? [])].find((node) => !node.closest('[inert]'));
      if (!box) {
        setSuggest(null);
        return;
      }
      const place = suggestPlace(box);
      setSuggest((current) => (current && current.rowId === suggestRow ? { ...current, ...place } : current));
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

  /** Drops a search that is waiting or on its way. */
  function stopLookUp() {
    if (searchTimer.current) window.clearTimeout(searchTimer.current);
    searchSeq.current += 1;
  }

  /** Typing in Product looks the material up, like a search box. */
  function lookUp(rowId: string, typed: string, box: HTMLElement, linked: boolean) {
    if (!searchMaterials) return;
    stopLookUp();
    const query = typed.replace(/\s+/g, ' ').trim();
    // The text of the material already on the row does not open the list again.
    if (query.length < 2 || linked) {
      setSuggest(null);
      return;
    }
    const ask = ++searchSeq.current;
    searchTimer.current = window.setTimeout(() => {
      searchMaterials(query).then((found) => {
        // The list belongs to the box being typed in, not to one already left.
        if (ask !== searchSeq.current || window.document.activeElement !== box) return;
        setSuggest({ rowId, query, items: found.slice(0, 8), index: 0, ...suggestPlace(box) });
      }).catch(() => undefined);
    }, 250);
  }

  function suggestKeys(event: ReactKeyboardEvent<HTMLElement>, rowId: string) {
    // Product is one line of text; Enter only picks from the list.
    if (event.key === 'Enter') event.preventDefault();
    if (!suggest || suggest.rowId !== rowId) return;
    if (event.key === 'Tab' && !suggest.items.length) {
      setSuggest(null);
      return;
    }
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
      pickMaterial(rowId, suggest.items[suggest.index], suggest.query);
    }
  }

  /** Puts the picked material on the row: Product, its visible name in the description, its unit and its sale price. */
  function pickMaterial(rowId: string, item: MaterialSelectItem, search: string) {
    stopLookUp();
    setSuggest(null);
    askedMaterials.current.add(item.material.id);
    setSeenMaterials((seen) => ({ ...seen, [item.material.id]: item.material }));
    const current = editor.documentRef.current;
    act({
      ...current,
      rows: current.rows.map((row) => {
        if (row.id !== rowId) return row;
        // The unit the material is sold in, written the way the system's unit list writes it.
        const sellingUnit = tradeUom(item.material, 'selling')?.unitName ?? item.material.unit;
        const unit = sellingUnit ? matchUnit(sellingUnit, units ?? []) || sellingUnit : row.unit;
        const unitPrice = pickedUnitPrice(row.unitPrice, isFilledIn(row, current) ? row.unitPrice : filledPrice.current[rowId], item.material.salePrice, isNonStock(item.material.stockType), current);
        if (unitPrice !== row.unitPrice) filledPrice.current[rowId] = unitPrice;
        const picked = { ...withPickedMaterial(row, item.material, search), unit };
        return unitPrice === row.unitPrice ? picked : withPriceSource(picked, unitPrice, item.material.salePrice, current);
      }),
    });
    setUnitDrafts((drafts) => {
      if (!(rowId in drafts)) return drafts;
      const next = { ...drafts };
      delete next[rowId];
      return next;
    });
    // Typing goes on after the name, so the size or brand can follow on the next line.
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
      const field = [...(sheetRef.current?.querySelectorAll<HTMLElement>(`[data-proforma-description="${rowId}"] [contenteditable="true"]`) ?? [])]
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

  /**
   * A typed unit goes on the row as the system writes it ("sqm" becomes "SQM"). One the system does not have
   * stays in the box with a warning and is not saved.
   */
  function typeUnit(row: ProformaRow, typed: string) {
    if (!units) {
      setRow(row.id, { unit: typed }, 'unit');
      return;
    }
    const matched = matchUnit(typed, units);
    setUnitDrafts((drafts) => {
      const next = { ...drafts };
      if (matched === null) next[row.id] = typed;
      else delete next[row.id];
      return next;
    });
    const unit = matched ?? '';
    if (unit === row.unit) return;
    const material = row.materialId ? seenMaterials[row.materialId] : undefined;
    if (!material || row.nonStock) {
      setRow(row.id, { unit }, 'unit');
      return;
    }
    // The material's prices are in the default currency, so a price filled in from them is changed there first.
    const before = isFilledIn(row, document) ? String(row.pricedFrom) : isForeign(document.currency) && row.unitPrice.trim() ? null : row.unitPrice;
    const after = before === null ? null : priceAfterUnitChange(material, before, unit);
    const next = after === null || after === before
      ? { ...row, unit }
      : withPriceSource({ ...row, unit }, Number(after) > 0 ? priceInDocument(Number(after), document) : after, Number(after), document);
    edit({ ...document, rows: document.rows.map((entry) => (entry.id === row.id ? next : entry)) }, `unit:${row.id}`);
  }

  function setInfoBox(boxId: string, patch: Partial<ProformaInfoBox>, key: string) {
    edit({ ...document, infoBoxes: (document.infoBoxes ?? []).map((box) => (box.id === boxId ? { ...box, ...patch } : box)) }, `${key}:${boxId}`);
  }

  /**
   * Drags a custom section to another spot in the info table, like a paragraph in Word: the column under the
   * pointer takes it, and the sections there move aside to make room. It never sits over the table's own lines.
   */
  function dragInfoBox(event: ReactPointerEvent<HTMLElement>, box: ProformaInfoBox) {
    event.preventDefault();
    event.stopPropagation();
    const table = event.currentTarget.closest('[data-info-table]');
    if (!(table instanceof HTMLElement)) return;
    const startX = event.clientX;
    const startY = event.clientY;
    // Where on the section it was taken, so a section dropped in blank space keeps its top under the pointer the same way.
    const grabY = startY - (event.currentTarget.closest('[data-info-box]')?.getBoundingClientRect().top ?? startY);
    const mm = 25.4 / 96;
    // A plain click is not a move: nothing changes until the pointer travels a few pixels.
    let started = false;
    const order = (boxes: ProformaInfoBox[]) => boxes.map((entry) => `${entry.id}:${infoColumnOf(entry)}:${entry.after ?? ''}:${entry.gapMm ?? ''}`).join(',');
    const move = (moveEvent: PointerEvent) => {
      if (!started) {
        if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 4) return;
        started = true;
        editor.pushHistory();
        setDraggingBox(box.id);
      }
      const current = editor.documentRef.current;
      const rect = table.getBoundingClientRect();
      const column: InfoColumn = moveEvent.clientX < rect.left + (rect.width * infoSplitPct(current)) / 100 ? 'left' : 'right';
      const columnNode = table.querySelector(`[data-info-col="${column}"]`);
      if (!columnNode) return;
      // The lines and sections of the column, top to bottom, without the one being moved.
      const items = [...columnNode.querySelectorAll<HTMLElement>(':scope > [data-flow-row], :scope > [data-info-box]')].filter((node) => node.dataset.infoBox !== box.id);
      const above = items.filter((node) => {
        const place = node.getBoundingClientRect();
        return place.top + place.height / 2 < moveEvent.clientY;
      });
      const previous = above[above.length - 1];
      const boxes = current.infoBoxes ?? [];
      let place: InfoBoxPlace = { column, after: 'top' };
      if (previous?.dataset.flowRow) place = { column, after: previous.dataset.flowRow };
      else if (previous?.dataset.infoBox) {
        const before = boxes.find((entry) => entry.id === previous.dataset.infoBox);
        place = { column, after: before?.after, afterBox: before?.id };
      }
      // Below the column's last line it stays where it is dropped, with blank space above it, like empty lines in Word.
      const lowest = previous && above.length === items.length ? previous.getBoundingClientRect().bottom : null;
      const gapMm = lowest === null ? 0 : (moveEvent.clientY - grabY - lowest) * mm;
      const next = moveInfoBox(boxes, box.id, place).map((entry) => (entry.id === box.id ? spaceInfoBox(entry, gapMm) : entry));
      if (order(next) !== order(boxes)) editor.update({ ...current, infoBoxes: next });
    };
    const up = () => {
      setDraggingBox(null);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  /** Sizes a custom section from its right edge, bottom edge or corner handle, like a Word text box. */
  function resizeInfoBox(event: ReactPointerEvent<HTMLElement>, box: ProformaInfoBox, mode: 'width' | 'height' | 'both') {
    event.preventDefault();
    event.stopPropagation();
    const node = event.currentTarget.closest('[data-info-box]');
    const column = node?.parentElement;
    if (!(node instanceof HTMLElement) || !column) return;
    const style = getComputedStyle(column);
    const columnPx = column.clientWidth - parseFloat(style.paddingLeft || '0') - parseFloat(style.paddingRight || '0') || 1;
    const start = node.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    const mm = 25.4 / 96;
    editor.pushHistory();
    setDraggingBox(box.id);
    const move = (moveEvent: PointerEvent) => {
      const size: { widthPct?: number; heightMm?: number } = {};
      if (mode !== 'height') size.widthPct = ((start.width + moveEvent.clientX - startX) / columnPx) * 100;
      if (mode !== 'width') size.heightMm = (start.height + moveEvent.clientY - startY) * mm;
      const current = editor.documentRef.current;
      editor.update({ ...current, infoBoxes: (current.infoBoxes ?? []).map((entry) => (entry.id === box.id ? sizeInfoBox(entry, size) : entry)) });
    };
    const up = () => {
      setDraggingBox(null);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  /**
   * Drags a custom section of the sheet to another spot, like a paragraph in Word: after the info table, the
   * items, the totals or another section. The parts below move down to make room; nothing is drawn over text.
   * Dropped below the sheet's last part, it keeps blank space above it.
   */
  function dragSheetSection(event: ReactPointerEvent<HTMLElement>, section: ProformaSection) {
    event.preventDefault();
    event.stopPropagation();
    const sheet = sheetRef.current;
    if (!sheet) return;
    const startX = event.clientX;
    const startY = event.clientY;
    const grabY = startY - (event.currentTarget.closest('[data-sheet-section]')?.getBoundingClientRect().top ?? startY);
    const mm = 25.4 / 96;
    let started = false;
    const order = (list: ProformaSection[]) => list.map((entry) => `${entry.id}:${entry.after ?? ''}:${entry.spaceMm ?? ''}`).join(',');
    const anchorOf = (blockId: string): SectionAnchor => {
      if (blockId === 'header') return 'header';
      if (blockId === 'items' || blockId === 'items-tools' || blockId.startsWith('row:')) return 'items';
      if (blockId === 'totals') return 'totals';
      return 'end';
    };
    const move = (moveEvent: PointerEvent) => {
      if (!started) {
        if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 4) return;
        started = true;
        editor.pushHistory();
        setDraggingBox(section.id);
      }
      const current = editor.documentRef.current;
      // The sheet's parts top to bottom (their first page only), without the one being moved and the sign block.
      const blocks = [...sheet.querySelectorAll<HTMLElement>('[data-break]')].filter((node) => node.dataset.break !== section.id && node.dataset.break !== 'sign');
      const above = blocks.filter((node) => {
        const rect = node.getBoundingClientRect();
        return rect.top + rect.height / 2 < moveEvent.clientY;
      });
      const previous = above[above.length - 1];
      const previousId = previous?.dataset.break ?? 'header';
      const before = current.sections.find((entry) => entry.id === previousId);
      const place = before ? { anchor: sectionAnchor(before), afterSection: before.id } : { anchor: anchorOf(previousId) };
      // Below the last part it stays where it is dropped, with blank space above it.
      const lowest = previous && above.length === blocks.length ? previous.getBoundingClientRect().bottom : null;
      const spaceMm = lowest === null ? 0 : (moveEvent.clientY - grabY - lowest) * mm - 2;
      const next = moveSheetSection(current.sections, section.id, place).map((entry) => (entry.id === section.id ? spaceSheetSection(entry, spaceMm) : entry));
      if (order(next) !== order(current.sections)) editor.update({ ...current, sections: next });
    };
    const up = () => {
      setDraggingBox(null);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  /** Sizes a custom section of the sheet from its right edge, bottom edge or corner handle. */
  function resizeSheetSection(event: ReactPointerEvent<HTMLElement>, section: ProformaSection, mode: 'width' | 'height' | 'both') {
    event.preventDefault();
    event.stopPropagation();
    const node = event.currentTarget.closest('[data-sheet-section]');
    const holder = node?.parentElement;
    if (!(node instanceof HTMLElement) || !holder) return;
    const holderPx = holder.clientWidth || 1;
    const start = node.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    const mm = 25.4 / 96;
    editor.pushHistory();
    setDraggingBox(section.id);
    const move = (moveEvent: PointerEvent) => {
      const size: { widthPct?: number; heightMm?: number } = {};
      if (mode !== 'height') size.widthPct = ((start.width + moveEvent.clientX - startX) / holderPx) * 100;
      if (mode !== 'width') size.heightMm = (start.height + moveEvent.clientY - startY) * mm;
      const current = editor.documentRef.current;
      editor.update({ ...current, sections: current.sections.map((entry) => (entry.id === section.id ? sizeInfoBox(entry, size) : entry)) });
    };
    const up = () => {
      setDraggingBox(null);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  /** Drags the info table's bottom line: the table grows or shrinks, never below its text. Double click puts it back. */
  function dragInfoLine(event: ReactPointerEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    const table = event.currentTarget.closest('[data-info-table]');
    if (!(table instanceof HTMLElement)) return;
    const columns = [...table.children].slice(0, 2).filter((child): child is HTMLElement => child instanceof HTMLElement);
    const mm = 25.4 / 96;
    const tableTop = table.getBoundingClientRect().top + table.clientTop;
    // The text's own height: the lowest line in either column.
    const textPx = Math.max(0, ...columns.map((column) => {
      const bottom = Math.max(column.getBoundingClientRect().top, ...[...column.children].filter((child) => getComputedStyle(child).position !== 'absolute').map((child) => child.getBoundingClientRect().bottom));
      return bottom - tableTop + parseFloat(getComputedStyle(column).paddingBottom || '0');
    }));
    const textMm = textPx * mm;
    const startMm = (columns[0]?.getBoundingClientRect().height ?? textPx) * mm;
    const startY = event.clientY;
    editor.pushHistory();
    const move = (moveEvent: PointerEvent) => {
      const rowsMm = Math.max(textMm, startMm + (moveEvent.clientY - startY) * mm);
      const next: ProformaDocument = { ...editor.documentRef.current, infoRowsMm: rowsMm - textMm < 0.5 ? undefined : infoHeightMm(rowsMm) };
      if (!next.infoRowsMm) delete next.infoRowsMm;
      editor.update(next);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  /** Moves the line between the info table's two columns. Double click puts it back. */
  function dragInfoSplit(event: ReactPointerEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    const table = event.currentTarget.closest('[data-info-table]');
    if (!table) return;
    editor.pushHistory();
    const width = table.getBoundingClientRect().width || 1;
    const startX = event.clientX;
    const startPct = infoSplitPct(document);
    const move = (moveEvent: PointerEvent) => {
      const current = editor.documentRef.current;
      editor.update({ ...current, infoSplitPct: infoSplitPct(current, startPct + ((moveEvent.clientX - startX) / width) * 100) });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  function openSave(content: { title: string; body: string; place: SheetSectionPlace; boxId?: string }) {
    setSectionName(plainText(content.title).slice(0, 80));
    setSaving(content);
  }

  async function runSectionAction() {
    if (sectionBusy) return;
    setSectionBusy(true);
    try {
      if (saving) {
        const saved = await savedSections.save(sectionName, saving.place === 'info'
          ? { title: withoutValues(saving.title), body: withoutValues(saving.body), place: saving.place }
          : { title: saving.title, body: saving.body, place: saving.place });
        // The Info box it was made from belongs to it too, unless it already came from another saved section.
        const current = editor.documentRef.current;
        const box = current.infoBoxes?.find((entry) => entry.id === saving.boxId);
        if (box && !savedSections.sections.some((entry) => entry.id === box.savedId)) {
          editor.update({ ...current, infoBoxes: current.infoBoxes?.map((entry) => (entry.id === box.id ? { ...entry, savedId: saved.id } : entry)) });
        }
        toast.success('Section saved');
        setSaving(null);
      } else if (renaming) {
        await savedSections.rename(renaming.id, sectionName);
        toast.success('Section renamed');
        setRenaming(null);
      } else if (deleting) {
        await savedSections.remove(deleting.id);
        toast.success('Saved section deleted');
        setDeleting(null);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong');
    } finally {
      setSectionBusy(false);
    }
  }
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
  const widths = proformaColumnWidths(paper ? { ...document, columns: paperColumns(document.columns) } : document);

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

  /** The minimum sale price a row's typed unit price is under. Null when it is fine. */
  function brokenMinimum(row: ProformaRow): string | null {
    const price = readNumber(row.unitPrice);
    const materialId = rowMaterialId(row);
    const material = materialId ? seenMaterials[materialId] : undefined;
    if (price === null || !material) return null;
    const minimum = minimumPriceIn(material, hasColumn(document, 'unit') ? row.unit : '', document);
    return isBelowMinimum(price, minimum, document) ? minimum : null;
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
    const column = fixedColumn(kind, code);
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

  let serial = 0;
  const serials = new Map<string, number>();
  for (const row of document.rows) {
    if (filled(row.description) || rowMoney(row, usePercent, decimals)) {
      serial += 1;
      serials.set(row.id, serial);
    }
  }

  /** The columns on this copy of the sheet: all of them in the system, without Product on the PDF. */
  const shownColumns = paper ? paperColumns(document.columns) : document.columns;
  const systemOnly = (column: ProformaColumn) => (column.kind === 'product' ? 'sheet-system-only' : '');

  function cell(row: ProformaRow, column: ProformaColumn) {
    if (column.kind === 'sl') return <span className="block text-center">{serials.get(row.id) ?? ''}</span>;
    if (column.kind === 'product') {
      if (readOnly) return <span className="block whitespace-pre-wrap break-words">{row.product}</span>;
      return (
        <textarea
          data-proforma-product={row.id}
          value={row.product ?? ''}
          rows={1}
          maxLength={2000}
          aria-label="Product"
          placeholder="Search"
          title="Search by IDs, item name, external item name or description. Not on the PDF."
          className="block w-full resize-none overflow-hidden break-words bg-transparent outline-none placeholder:text-[#94a3b8]"
          style={{ fieldSizing: 'content' } as CSSProperties}
          onKeyDown={(event) => suggestKeys(event, row.id)}
          onChange={(event) => {
            const next = withProduct(row, event.target.value);
            edit({ ...document, rows: document.rows.map((entry) => (entry.id === row.id ? next : entry)) }, `product:${row.id}`);
            lookUp(row.id, event.target.value, event.currentTarget, Boolean(rowMaterialId(next)));
          }}
        />
      );
    }
    if (column.kind === 'description') {
      return (
        <div data-proforma-description={row.id}>
          <RichText value={row.description} readOnly={readOnly} onChange={(description) => setRow(row.id, { description }, 'description')} />
        </div>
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
      if (readOnly) return <span className="block text-center">{row.unit}</span>;
      const draft = unitDrafts[row.id];
      const unknown = draft !== undefined && draft.trim() !== '';
      return (
        <span className="block">
          <input
            value={draft ?? row.unit}
            list="proforma-units"
            maxLength={20}
            aria-label="Unit"
            aria-invalid={unknown || undefined}
            title={unknown ? `"${draft.trim()}" is not a unit in the system. It is not saved.` : undefined}
            className={`w-full bg-transparent text-center outline-none ${unknown ? 'rounded-sm text-[#b91c1c] ring-1 ring-[#ef4444]' : ''}`}
            onChange={(event) => typeUnit(row, event.target.value)}
          />
          {unknown ? <span className="quotation-edit-only block text-center text-[7pt] leading-tight text-[#b91c1c]">Not in units</span> : null}
        </span>
      );
    }
    if (column.kind === 'total') {
      const money = rowMoney(row, usePercent, decimals);
      return <span className="block text-right tabular-nums">{money ? amountText(money.totalFils) : ''}</span>;
    }
    const key = column.kind as 'quantity' | 'unitPrice' | 'percent';
    if (readOnly) {
      const value = row[key];
      const money = rowMoney(row, usePercent, decimals);
      const shown = key === 'percent' && value && money
        ? `${value}%`
        : key === 'unitPrice' && money
          ? amountText(money.unitPriceFils)
          : value;
      return <span className={`block tabular-nums ${key === 'unitPrice' ? 'text-right' : 'text-center'}`}>{shown}</span>;
    }
    const minimum = key === 'unitPrice' ? brokenMinimum(row) : null;
    return (
      <span className={minimum === null ? 'flex items-center' : 'block'}>
        <input
          value={row[key]}
          inputMode="decimal"
          aria-label={column.name}
          aria-invalid={minimum !== null || undefined}
          title={minimum === null ? undefined : `The minimum sale price of this item is ${code} ${minimum}. It cannot be saved below that.`}
          className={`min-w-0 bg-transparent tabular-nums outline-none ${key === 'unitPrice' ? 'text-right' : 'text-center'} ${minimum === null ? 'flex-1' : 'w-full rounded-sm text-[#b91c1c] ring-1 ring-[#ef4444]'}`}
          onChange={(event) => setRow(row.id, { [key]: event.target.value } as Partial<ProformaRow>, key)}
        />
        {key === 'percent' ? <span>%</span> : null}
        {minimum === null ? null : <span className="quotation-edit-only block text-right text-[7pt] leading-tight text-[#b91c1c]">Minimum {minimum}</span>}
      </span>
    );
  }

  function renderHeader() {
    const flowKeys: Record<InfoColumn, Set<string>> = {
      left: new Set(['top', 'date', 'lpo', 'invoice', 'proforma', 'wo', ...document.infoRows.map((row) => `info:${row.id}`)]),
      right: new Set(['top', 'name', 'address', 'trn', 'contact', 'phone', 'project']),
    };
    /** The custom sections under one line of a column; with no line, the ones after the column's last line. */
    const sectionsAfter = (column: InfoColumn, line?: string) => (document.infoBoxes ?? [])
      .filter((box) => infoColumnOf(box) === column && (line ? box.after === line : !box.after || !flowKeys[column].has(box.after)))
      .map(renderInfoBox);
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
        {isHidden(document, 'trn') ? null : <div className="flex items-center justify-center gap-1 text-center text-[10pt] font-semibold">
          <span>TRN:</span>
          {readOnly ? <span>{document.trn}</span> : (
            <input
              value={document.trn}
              aria-label="TRN"
              className="bg-transparent text-center outline-none"
              style={{ width: `${Math.max(document.trn.length, 6) + 1}ch` }}
              onChange={(event) => edit({ ...document, trn: event.target.value }, 'trn')}
            />
          )}
        </div>}
        <div
          data-info-table
          className="relative mt-1.5 grid border border-black text-[9.5pt] leading-snug"
          style={{ gridTemplateColumns: `${infoSplitPct(document)}% ${100 - infoSplitPct(document)}%`, gridTemplateRows: document.infoRowsMm ? `minmax(${document.infoRowsMm}mm, auto)` : undefined }}
        >
          <div data-info-col="left" className="px-2 py-0.5">
            {sectionsAfter('left', 'top')}
            <div data-flow-row="date" className="flex items-center gap-1"><span className="w-[24mm] shrink-0 font-semibold">Date</span><span>:</span>{readOnly ? proformaSlashDate(document.date) : <DocumentDateField value={document.date} onChange={(date) => edit({ ...document, date }, 'date')} />}</div>
            {sectionsAfter('left', 'date')}
            {isHidden(document, 'lpo') || (readOnly && !filled(document.lpoNumber)) ? null : <div data-flow-row="lpo" className={`flex items-start gap-1 ${ifFilled(filled(document.lpoNumber))}`}><span className="w-[24mm] shrink-0 font-semibold">LPO No</span><span>:</span><RichText value={document.lpoNumber} readOnly={readOnly} className="min-w-0 flex-1" onChange={(lpoNumber) => edit({ ...document, lpoNumber }, 'lpo')} /></div>}
            {sectionsAfter('left', 'lpo')}
            {invoiceNumber ? <div data-flow-row="invoice" className="flex items-start gap-1"><span className="w-[24mm] shrink-0 font-semibold">Inv No</span><span>:</span><span className="min-w-0 flex-1">{invoiceNumber}</span></div> : null}
            {sectionsAfter('left', 'invoice')}
            {(invoiceNumber && !proformaNumber) || isHidden(document, 'proforma') ? null : <div data-flow-row="proforma" className="flex items-start gap-1"><span className="w-[24mm] shrink-0 font-semibold">Pro. Inv No</span><span>:</span><span className="min-w-0 flex-1">{proformaNumber}</span></div>}
            {sectionsAfter('left', 'proforma')}
            {isHidden(document, 'wo') || (readOnly && !filled(document.woNumber)) ? null : <div data-flow-row="wo" className={`flex items-start gap-1 ${ifFilled(filled(document.woNumber))}`}><span className="w-[24mm] shrink-0 font-semibold">W.O No</span><span>:</span><RichText value={document.woNumber} readOnly={readOnly} className="min-w-0 flex-1" onChange={(woNumber) => edit({ ...document, woNumber }, 'wo')} /></div>}
            {sectionsAfter('left', 'wo')}
            {document.infoRows.map((row) => (
              <Fragment key={row.id}>
                {readOnly && !filled(row.value) ? null : (
                  <div data-flow-row={`info:${row.id}`} className={`flex items-start gap-1 ${ifFilled(filled(row.value))}`}>
                    <RichText value={row.label} readOnly={readOnly} className="w-[24mm] shrink-0 font-semibold" onChange={(label) => edit({ ...document, infoRows: document.infoRows.map((entry) => (entry.id === row.id ? { ...entry, label } : entry)) }, `info-label:${row.id}`)} />
                    <span>:</span>
                    <RichText value={row.value} readOnly={readOnly} className="min-w-0 flex-1" onChange={(value) => edit({ ...document, infoRows: document.infoRows.map((entry) => (entry.id === row.id ? { ...entry, value } : entry)) }, `info-value:${row.id}`)} />
                    {readOnly ? null : <RemoveButton label="Remove row" onClick={() => act({ ...document, infoRows: document.infoRows.filter((entry) => entry.id !== row.id) })} />}
                  </div>
                )}
                {sectionsAfter('left', `info:${row.id}`)}
              </Fragment>
            ))}
            {sectionsAfter('left')}
            {readOnly ? null : (
              <button type="button" className="quotation-edit-only text-[10px] text-slate-500" onClick={() => act({ ...document, infoRows: [...document.infoRows, emptyInfoRow()] })}>Add info row</button>
            )}
          </div>
          <div data-info-col="right" className="px-2 py-0.5">
            {sectionsAfter('right', 'top')}
            {readOnly && !filled(document.customer.name) ? null : (
              <div data-flow-row="name" className={ifFilled(filled(document.customer.name))}>
                <RichText
                  value={document.customer.name}
                  readOnly={readOnly}
                  className="font-semibold"
                  onChange={(value) => edit({ ...document, customer: { ...document.customer, name: value } }, 'customer-name')}
                />
              </div>
            )}
            {sectionsAfter('right', 'name')}
            {customerRows.map(({ key, label }) => (
              <Fragment key={key}>
                {isHidden(document, key === 'trn' ? 'customerTrn' : key) || (readOnly && !filled(document.customer[key])) ? null : (
                  <div data-flow-row={key} className={`flex items-start gap-1 ${ifFilled(filled(document.customer[key]))}`}>
                    <span className="w-[26mm] shrink-0 font-semibold">{label}</span>
                    <span>:</span>
                    <RichText
                      value={document.customer[key]}
                      readOnly={readOnly}
                      className="min-w-0 flex-1"
                      onChange={(value) => edit({ ...document, customer: { ...document.customer, [key]: value } }, `customer-${key}`)}
                    />
                  </div>
                )}
                {sectionsAfter('right', key)}
              </Fragment>
            ))}
            {isHidden(document, 'project') || (readOnly && !filled(document.project)) ? null : (
              <div data-flow-row="project" className={`flex items-start gap-1 ${ifFilled(filled(document.project))}`}>
                <span className="w-[26mm] shrink-0 font-semibold">Project</span>
                <span>:</span>
                <RichText value={document.project} readOnly={readOnly} className="min-w-0 flex-1" onChange={(project) => edit({ ...document, project }, 'project')} />
              </div>
            )}
            {sectionsAfter('right', 'project')}
            {sectionsAfter('right')}
          </div>
          {readOnly ? null : (
            <span
              role="separator"
              aria-orientation="horizontal"
              aria-label="Drag to change the height of the info box"
              title="Drag to change the height of the info box"
              className="quotation-edit-only absolute inset-x-0 -bottom-[4px] z-20 h-[7px] cursor-row-resize hover:bg-sky-400/40"
              onPointerDown={dragInfoLine}
              onDoubleClick={() => {
                const next = { ...document };
                delete next.infoRowsMm;
                act(next);
              }}
            />
          )}
          {/* The line between the two columns runs the table's full height. */}
          <span aria-hidden className="pointer-events-none absolute inset-y-0 border-l border-black" style={{ left: `${infoSplitPct(document)}%` }} />
          {readOnly ? null : (
            <span
              role="separator"
              aria-orientation="vertical"
              aria-label="Drag to change the column width"
              title="Drag to change the column width"
              className="quotation-edit-only absolute inset-y-0 z-20 -ml-[4px] w-[7px] cursor-col-resize hover:bg-sky-400/40"
              style={{ left: `${infoSplitPct(document)}%` }}
              onPointerDown={dragInfoSplit}
              onDoubleClick={() => {
                const next = { ...document };
                delete next.infoSplitPct;
                act(next);
              }}
            />
          )}
        </div>
      </div>
    );
  }

  /** The saved sections of one place: Info boxes in the Info panel, sections below the totals in Add to the sheet. */
  function renderSavedSections(place: SheetSectionPlace) {
    const list = savedSections.sections.filter((saved) => saved.place === place);
    if (!list.length) return null;
    return (
      <div className="mt-2 border-t border-border pt-2">
        <p className="text-[11px] font-semibold text-muted-foreground">Saved sections</p>
        <div className="mt-1 flex flex-col gap-1">
          {list.map((saved) => (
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
                <span className="min-w-0 flex-1 truncate text-sm font-medium" title={saved.name}>{saved.name}</span>
                {place === 'info' && saved.storeData ? <span title="Store data is on" className="inline-flex text-primary"><Database className="size-3.5" /></span> : null}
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
                    <span role="menu" ref={(node) => node?.scrollIntoView({ block: 'nearest' })} className="absolute right-0 top-6 z-40 flex w-44 flex-col rounded-md border border-border bg-popover py-1 text-xs shadow-md" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
                      <button type="button" role="menuitem" className="flex items-center gap-2 px-2 py-1.5 text-left hover:bg-muted" onClick={() => { setMenuSaved(null); setSectionName(saved.name); setRenaming({ id: saved.id, name: saved.name }); }}>
                        <Pencil className="size-3.5" />Edit name
                      </button>
                      {/* Store data is for the info table's sections only. */}
                      {place === 'info' ? (
                      <button
                        type="button"
                        role="menuitemcheckbox"
                        aria-checked={saved.storeData}
                        title="Keep what this section says on each proforma and invoice as data for the customer, to search later"
                        className="flex items-center gap-2 px-2 py-1.5 text-left hover:bg-muted"
                        onClick={() => {
                          savedSections.setStoreData(saved.id, !saved.storeData)
                            .then(() => toast.success(saved.storeData ? 'Store data is off' : 'Store data is on: saved documents keep this section as data'))
                            .catch((error: unknown) => toast.error(error instanceof Error ? error.message : 'Could not change Store data'));
                        }}
                      >
                        <Database className="size-3.5" />
                        <span className="flex-1">Store data</span>
                        <span aria-hidden className={`relative inline-block h-3.5 w-6 rounded-full transition-colors ${saved.storeData ? 'bg-primary' : 'bg-muted-foreground/40'}`}>
                          <span className={`absolute top-0.5 size-2.5 rounded-full bg-white transition-all ${saved.storeData ? 'left-3' : 'left-0.5'}`} />
                        </span>
                      </button>
                      ) : null}
                      <button type="button" role="menuitem" className="flex items-center gap-2 px-2 py-1.5 text-left text-destructive hover:bg-muted" onClick={() => { setMenuSaved(null); setDeleting({ id: saved.id, name: saved.name }); }}>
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
                  <p>Add this section to the sheet?</p>
                  <div className="mt-1.5 flex justify-end gap-1">
                    <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => setConfirmSaved(null)}>Cancel</Button>
                    <Button
                      type="button"
                      size="sm"
                      className="h-6 px-2 text-xs"
                      autoFocus
                      onClick={() => {
                        act(place === 'info'
                          ? { ...document, infoBoxes: [...(document.infoBoxes ?? []), { ...emptyInfoBox({ title: saved.title, body: saved.body }), savedId: saved.id }] }
                          : { ...document, sections: [...document.sections, { ...emptySection(), name: saved.title, body: saved.body, savedId: saved.id }] });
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

  /** A custom section in the info table's flow. While editing it moves by dragging its edge or grip. */
  function renderInfoBox(box: ProformaInfoBox) {
    // The padding and border sit out in the column's margin, so the text lines up with the lines above and below.
    const frame = box.bordered ? 'border-black' : readOnly ? 'border-transparent' : 'quotation-draft-box border-dashed border-slate-400';
    const dragging = draggingBox === box.id ? 'bg-sky-50 ring-2 ring-sky-400' : '';
    const suggests = !readOnly && Boolean(customerId) && savedSections.sections.some((saved) => saved.id === box.savedId && saved.storeData);
    const text = (
      <>
        <RichText value={box.title} readOnly={readOnly} className="font-semibold" onChange={(title) => setInfoBox(box.id, { title }, pickingValue.current ? 'info-box-pick' : 'info-box-title')} />
        <RichText value={box.body} readOnly={readOnly} allowTable className="min-h-[4mm] w-full leading-snug" onChange={(body) => setInfoBox(box.id, { body }, pickingValue.current ? 'info-box-pick' : 'info-box-body')} />
      </>
    );
    return (
      <div
        key={box.id}
        data-info-box={box.id}
        className={`group/info relative -mx-[calc(0.5rem+1px)] border px-2 ${frame} ${dragging}`}
        style={{ width: box.widthPct ? `${box.widthPct}%` : undefined, minHeight: box.heightMm ? `${box.heightMm}mm` : undefined, marginTop: box.gapMm ? `${box.gapMm}mm` : undefined }}
      >
        {readOnly ? null : (
          <span className="quotation-edit-only absolute -top-3 right-1 z-30 hidden items-center gap-0.5 rounded border border-[#d4d4d4] bg-white text-[#64748b] shadow-sm group-hover/info:flex group-focus-within/info:flex">
            <button type="button" aria-label="Drag to move" title="Drag to move" className="inline-flex size-5 cursor-move items-center justify-center rounded hover:bg-[#e8eef5]" onPointerDown={(event) => dragInfoBox(event, box)}>
              <GripVertical className="size-3.5" />
            </button>
            <button type="button" aria-label="Border" title={box.bordered ? 'Remove border' : 'Add border'} className="inline-flex size-5 items-center justify-center rounded hover:bg-[#e8eef5]" onClick={() => act({ ...document, infoBoxes: (document.infoBoxes ?? []).map((entry) => (entry.id === box.id ? { ...entry, bordered: !entry.bordered || undefined } : entry)) })}>
              <Square className="size-3.5" />
            </button>
            <button type="button" aria-label="Save for later" title="Save for later" className="inline-flex size-5 items-center justify-center rounded hover:bg-[#e8eef5]" onClick={() => openSave({ title: box.title, body: box.body, place: 'info', boxId: box.id })}>
              <Save className="size-3.5" />
            </button>
            <RemoveButton label="Remove box" onClick={() => act({ ...document, infoBoxes: (document.infoBoxes ?? []).filter((entry) => entry.id !== box.id) })} />
          </span>
        )}
        {/* The frame moves the section: its border and the blank margin inside it, never the text. */}
        {readOnly ? null : (['-top-[4px] inset-x-0 h-[8px]', '-left-[4px] inset-y-0 w-[10px]', '-right-[4px] inset-y-0 w-[10px]', '-bottom-[4px] inset-x-0 h-[8px]'] as const).map((edge) => (
          <span key={edge} aria-hidden className={`quotation-edit-only absolute z-10 cursor-move ${edge}`} onPointerDown={(event) => dragInfoBox(event, box)} />
        ))}
        {readOnly ? null : (
          <span
            role="button"
            aria-label="Drag to move the section"
            title="Drag to move the section"
            className="quotation-edit-only absolute -left-[11px] top-0 z-20 hidden h-5 w-[10px] cursor-move items-center justify-center rounded-l border border-r-0 border-sky-600 bg-white text-sky-700 group-hover/info:flex group-focus-within/info:flex"
            onPointerDown={(event) => dragInfoBox(event, box)}
          >
            <GripVertical className="size-3" />
          </span>
        )}
        {readOnly ? null : ([
          { mode: 'width', label: 'Drag to change the width', place: '-right-[4px] top-1/2 -mt-[4px] cursor-ew-resize' },
          { mode: 'height', label: 'Drag to change the height', place: '-bottom-[4px] left-1/2 -ml-[4px] cursor-ns-resize' },
          { mode: 'both', label: 'Drag to change the size', place: '-bottom-[4px] -right-[4px] cursor-nwse-resize' },
        ] as const).map((handle) => (
          <span
            key={handle.mode}
            role="separator"
            aria-label={handle.label}
            title={handle.label}
            className={`quotation-edit-only absolute z-20 hidden size-[8px] border border-sky-600 bg-white group-hover/info:block group-focus-within/info:block ${handle.place}`}
            onPointerDown={(event) => resizeInfoBox(event, box, handle.mode)}
            onDoubleClick={() => act({ ...document, infoBoxes: (document.infoBoxes ?? []).map((entry) => (entry.id === box.id ? sizeInfoBox({ ...entry, widthPct: undefined, heightMm: undefined }, {}) : entry)) })}
          />
        ))}
        {suggests && box.savedId ? (
          <SectionSuggest
            customerId={customerId}
            savedId={box.savedId}
            invoiceId={documentId}
            onPicking={(picking) => { pickingValue.current = picking; }}
          >
            {text}
          </SectionSuggest>
        ) : text}
      </div>
    );
  }

  function itemColgroup() {
    return (
      <colgroup>
        {shownColumns.map((column) => <col key={column.id} className={systemOnly(column)} style={{ width: `${widths[column.id]}%` }} />)}
      </colgroup>
    );
  }

  function itemRow(row: ProformaRow) {
    const columns = shownColumns;
    return (
              <tr key={row.id} className="group/row align-top" style={{ ...(row.shade ? { backgroundColor: row.shade } : {}), ...rowHeightStyle(document.rowHeights?.[row.id]) }}>
                {columns.map((column, index) => (
                  <td key={column.id} className={`relative border border-black px-[3px] py-px ${systemOnly(column)}`} style={rowHeightStyle(document.rowHeights?.[row.id])}>
                    {cell(row, column)}
                    {cellEdges(row.id, column, columns[index + 1])}
                    {!readOnly && index === columns.length - 1 ? (
                      // The row tools sit just outside the table, in the page margin, so the amount stays in view.
                      <span className={`quotation-edit-only absolute left-full top-0 z-30 flex-col items-center gap-0.5 rounded border border-[#d4d4d4] shadow-sm ${shadeRow === row.id ? 'flex' : 'hidden group-hover/row:flex group-focus-within/row:flex'}`} style={{ backgroundColor: '#ffffff' }}>
                        <button type="button" aria-label="Row colour" title="Row colour" className="inline-flex size-5 items-center justify-center rounded text-[#64748b] hover:bg-[#e8eef5]" onClick={() => setShadeRow((open) => (open === row.id ? null : row.id))}>
                          <Paintbrush className="size-3" />
                        </button>
                        <RemoveButton label="Remove row" onClick={() => (row.product?.trim() || filled(row.description) || row.quantity || row.unitPrice ? setRemoveRow(row) : act({ ...document, rows: document.rows.filter((entry) => entry.id !== row.id) }))} />
                        {shadeRow === row.id ? (
                          <span className="absolute right-full top-0 z-40 mr-1 flex gap-1 whitespace-nowrap rounded border border-[#d4d4d4] p-1 shadow" style={{ backgroundColor: '#ffffff', color: '#111111' }}>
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
    const columns = shownColumns;
    const first = shownRows[0];
    return (
      <table className="quotation-item-table w-full table-fixed border-collapse border border-black text-[9.5pt] leading-tight">
        {itemColgroup()}
          <thead>
            <tr className="bg-[#d9e2f3] text-center text-[9pt] font-semibold leading-tight" style={rowHeightStyle(document.rowHeights?.header)}>
              {columns.map((column, index) => {
                const next = columns[index + 1];
                return (
                  <th key={column.id} className={`group/col relative border border-black px-[2px] py-px align-middle ${systemOnly(column)}`} style={rowHeightStyle(document.rowHeights?.header)}>
                    {readOnly ? column.name : (
                      <>
                        <textarea
                          value={column.name}
                          aria-label="Column name"
                          maxLength={60}
                          rows={1}
                          className="block w-full resize-none overflow-hidden bg-transparent text-center font-semibold leading-tight outline-none"
                          style={{ fieldSizing: 'content' } as CSSProperties}
                          onChange={(event) => edit({ ...document, columns: columns.map((entry) => (entry.id === column.id ? { ...entry, name: event.target.value.replace(/\n/g, ' ') } : entry)) }, `column:${column.id}`)}
                        />
                        {/* Above the title, only while the pointer or the cursor is on it, so the titles take no extra line. */}
                        <span className="quotation-edit-only absolute bottom-full left-1/2 z-30 hidden -translate-x-1/2 items-center gap-0.5 rounded border border-[#d4d4d4] bg-white px-0.5 font-normal text-slate-500 shadow-sm group-hover/col:flex group-focus-within/col:flex" style={{ backgroundColor: '#ffffff' }}>
                          <button type="button" aria-label="Move column left" title="Move left" disabled={index === 0} className="disabled:opacity-30" onClick={() => moveColumn(column.id, -1)}><ChevronLeft className="size-3" /></button>
                          <button type="button" aria-label="Move column right" title="Move right" disabled={index === columns.length - 1} className="disabled:opacity-30" onClick={() => moveColumn(column.id, 1)}><ChevronRight className="size-3" /></button>
                          {REQUIRED_COLUMNS.includes(column.kind) ? null : <RemoveButton label="Remove column" onClick={() => removeColumn(column)} />}
                        </span>
                      </>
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
      <table className="quotation-item-table sheet-joined w-full table-fixed border-collapse border border-black text-[9.5pt] leading-tight">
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
          {(units ?? UNIT_SUGGESTIONS).map((unit) => <option key={unit} value={unit} />)}
        </datalist>
      </div>
    );
  }

  function renderTotals() {
    // A proforma saved before the sheet existed has no words yet; show the automatic ones.
    const words = syncProformaWords(document, vatHundredths);
    const totalShare = widths.total ?? 15;
    // An invoice in another currency also shows its VAT and total in the default one, with the rate.
    const rate = documentRate(document);
    const converted = invoiceNumber !== undefined && isForeign(document.currency) && rate != null && totals.subtotalFils > 0
      ? documentInBase({ lineMinor: [totals.subtotalFils], vatMinor: totals.vatFils, decimals, rate })
      : null;
    const inBase = converted && isForeign(document.currency)
      ? { code: document.currency.base, rate: rateText(document.currency), vatFils: converted.vatFils, totalFils: converted.subtotalFils + converted.vatFils }
      : null;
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
            {row('subtotal', 'SUB TOTAL', amountText(totals.subtotalFils), true)}
            {document.includeVat ? row('vat', vatLabel, amountText(totals.vatFils)) : null}
            {document.deductions.length ? row('gross', 'SUB TOTAL', amountText(totals.grossFils), true) : null}
            {!readOnly && totals.deductionFils > totals.grossFils ? (
              <tr key="too-much" className="quotation-edit-only">
                <td colSpan={2} className="border border-black px-2 py-0.5 text-center text-[9pt] font-semibold" style={{ color: '#dc2626' }}>
                  Payment received is more than the total. Lower it to save.
                </td>
              </tr>
            ) : null}
            {document.deductions.map((deduction) => {
              const fils = deductionFils(deduction, decimals);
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
                readOnly ? `(${amountText(fils)})` : (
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
            {row('grand', 'GRAND TOTAL', amountText(totals.grandFils), true, undefined, 'bg-[#d9e2f3]')}
            {inBase && document.includeVat ? row('base-vat', <>VAT IN {inBase.code} <span className="text-[8.5pt]">({inBase.rate})</span></>, filsText(inBase.vatFils)) : null}
            {inBase ? row('base-total', <>TOTAL IN {inBase.code}{document.includeVat ? ' INCLUDING VAT' : <> <span className="text-[8.5pt]">({inBase.rate})</span></>}</>, filsText(inBase.totalFils)) : null}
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
                      <button type="button" className="quotation-edit-only shrink-0 rounded border border-slate-400 px-1 text-[10px]" onClick={() => act({ ...document, amountWordsCustomized: false, amountWords: filsInWords(totals.grandFils, code) })}>Auto</button>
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
              <button type="button" className="quotation-edit-only shrink-0 rounded border border-slate-400 px-1 text-[10px]" onClick={() => act({ ...document, noteCustomized: false, note: defaultNote(totals.grandFils, code) })}>Auto</button>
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

  /** A custom section in the sheet's flow. While editing it moves by dragging its edge or grip, like the info table's. */
  function renderSection(sectionId: string) {
    const section = document.sections.find((entry) => entry.id === sectionId);
    if (!section) return null;
    const setSection = (patch: Partial<ProformaSection>) => document.sections.map((entry) => (entry.id === section.id ? { ...entry, ...patch } : entry));
    // The padding and border sit out in the page margin, so the text lines up with the rest of the sheet.
    const frame = section.bordered ? 'border-black' : readOnly ? 'border-transparent' : 'quotation-draft-box border-dashed border-slate-400';
    const dragging = draggingBox === section.id ? 'bg-sky-50 ring-2 ring-sky-400' : '';
    return (
      <>
        {section.spaceMm ? <div aria-hidden style={{ height: `${section.spaceMm}mm` }} /> : null}
        <div
          data-sheet-section={section.id}
          className={`group/info relative -mx-[calc(0.5rem+1px)] border px-2 ${frame} ${dragging}`}
          style={{ width: section.widthPct ? `${section.widthPct}%` : undefined, minHeight: section.heightMm ? `${section.heightMm}mm` : undefined }}
        >
          {readOnly ? null : (
            <span className="quotation-edit-only absolute -top-3 right-1 z-30 hidden items-center gap-0.5 rounded border border-[#d4d4d4] bg-white text-[#64748b] shadow-sm group-hover/info:flex group-focus-within/info:flex">
              <button type="button" aria-label="Drag to move" title="Drag to move" className="inline-flex size-5 cursor-move items-center justify-center rounded hover:bg-[#e8eef5]" onPointerDown={(event) => dragSheetSection(event, section)}>
                <GripVertical className="size-3.5" />
              </button>
              <button type="button" aria-label="Border" title={section.bordered ? 'Remove border' : 'Add border'} className="inline-flex size-5 items-center justify-center rounded hover:bg-[#e8eef5]" onClick={() => act({ ...document, sections: setSection({ bordered: !section.bordered || undefined }) })}>
                <Square className="size-3.5" />
              </button>
              <button type="button" aria-label="Save for later" title="Save for later" className="inline-flex size-5 items-center justify-center rounded hover:bg-[#e8eef5]" onClick={() => openSave({ title: section.name, body: section.body, place: 'bottom' })}>
                <Save className="size-3.5" />
              </button>
              <RemoveButton label="Remove section" onClick={() => act({ ...document, sections: document.sections.filter((entry) => entry.id !== section.id) })} />
            </span>
          )}
          {/* The frame moves the section: its border and the blank margin inside it, never the text. */}
          {readOnly ? null : (['-top-[4px] inset-x-0 h-[8px]', '-left-[4px] inset-y-0 w-[10px]', '-right-[4px] inset-y-0 w-[10px]', '-bottom-[4px] inset-x-0 h-[8px]'] as const).map((edge) => (
            <span key={edge} aria-hidden className={`quotation-edit-only absolute z-10 cursor-move ${edge}`} onPointerDown={(event) => dragSheetSection(event, section)} />
          ))}
          {readOnly ? null : (
            <span
              role="button"
              aria-label="Drag to move the section"
              title="Drag to move the section"
              className="quotation-edit-only absolute -left-[11px] top-0 z-20 hidden h-5 w-[10px] cursor-move items-center justify-center rounded-l border border-r-0 border-sky-600 bg-white text-sky-700 group-hover/info:flex group-focus-within/info:flex"
              onPointerDown={(event) => dragSheetSection(event, section)}
            >
              <GripVertical className="size-3" />
            </span>
          )}
          {readOnly ? null : ([
            { mode: 'width', label: 'Drag to change the width', place: '-right-[4px] top-1/2 -mt-[4px] cursor-ew-resize' },
            { mode: 'height', label: 'Drag to change the height', place: '-bottom-[4px] left-1/2 -ml-[4px] cursor-ns-resize' },
            { mode: 'both', label: 'Drag to change the size', place: '-bottom-[4px] -right-[4px] cursor-nwse-resize' },
          ] as const).map((handle) => (
            <span
              key={handle.mode}
              role="separator"
              aria-label={handle.label}
              title={handle.label}
              className={`quotation-edit-only absolute z-20 hidden size-[8px] border border-sky-600 bg-white group-hover/info:block group-focus-within/info:block ${handle.place}`}
              onPointerDown={(event) => resizeSheetSection(event, section, handle.mode)}
              onDoubleClick={() => act({ ...document, sections: document.sections.map((entry) => (entry.id === section.id ? sizeInfoBox({ ...entry, widthPct: undefined, heightMm: undefined }, {}) : entry)) })}
            />
          ))}
          <RichText value={section.name} readOnly={readOnly} className="text-[10pt] font-semibold" onChange={(name) => edit({ ...document, sections: setSection({ name }) }, `section-name:${section.id}`)} />
          <RichText value={section.body} readOnly={readOnly} allowTable className="min-h-[5mm] w-full text-[9.5pt] leading-snug" onChange={(body) => edit({ ...document, sections: setSection({ body }) }, `section-body:${section.id}`)} />
        </div>
      </>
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
            {stock ? <InvoiceStockPanel document={document} jobIds={stock.jobIds} invoiceId={stock.invoiceId} onChange={act} /> : null}
            <div className="rounded-lg border border-border bg-background p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Info</p>
              <div className="mt-2 flex flex-col">
                {HEADER_FIELDS.map((field) => (
                  <SideToggle key={field.key} label={field.label} checked={!isHidden(document, field.key)} onChange={(shown) => act(setFieldShown(document, field.key, shown))} />
                ))}
              </div>
              <div className="mt-2 flex flex-col gap-2">
                <SideButton onClick={() => act({ ...document, infoRows: [...document.infoRows, emptyInfoRow()] })} hint="Quotation No, payment term">+ Info row</SideButton>
                <SideButton onClick={() => act({ ...document, infoBoxes: [...(document.infoBoxes ?? []), emptyInfoBox()] })} hint="Text box under the info lines; drag its edge to move it">+ Custom section</SideButton>
              </div>
              {renderSavedSections('info')}
            </div>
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
                        label={`${isForeign(document.currency) ? `${document.currency.base} ` : ''}${filsText(payment.amountFils)} on ${dayText(payment.date)}, ${payment.reference}`}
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
                <SideButton onClick={() => act({ ...document, sections: [...document.sections, emptySection()] })} hint="Bank details, terms; drag its edge to place it anywhere">+ Custom section</SideButton>
                {renderSavedSections('bottom')}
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
              {pad ? <img src={pad} alt="" className="pointer-events-none absolute inset-0 h-full w-full object-fill" /> : null}
              <div className="relative z-[1] h-full px-[14mm] pb-[26mm] pt-[40mm]">
                {/* Clipped top and bottom only: a custom section's frame and handles sit just outside the text, in the page margin. */}
                <div data-quotation-frame className="flex flex-col" style={{ height: `${PAGE_INNER_MM}mm`, overflowX: 'visible', overflowY: 'clip' }}>
                  {page.some((slice) => slice.id === 'header') ? <div data-break="header" className="shrink-0">{renderHeader()}</div> : null}
                  {page.filter((slice) => slice.id !== 'header').map((slice, sliceIndex) => {
                    const isFirst = slice.top === 0;
                    // A table that follows the one above shares its line; at the top of a page it draws its own.
                    // After a custom section, a table part draws its own top line and keeps the usual gap.
                    const shown = page.filter((entry) => entry.id !== 'header');
                    const afterSection = sliceIndex > 0 && sectionIds.has(shown[sliceIndex - 1].id);
                    const pageTop = (sliceIndex === 0 && !page.some((entry) => entry.id === 'header')) || afterSection;
                    const gap = !afterSection && (slice.id === 'totals' || slice.id === 'items-tools' || slice.id.startsWith('row:')) ? 0 : 2;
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
                        <div data-slice-clip data-slice-mirror={isFirst ? undefined : ''} inert={isFirst ? undefined : true} style={slice.height > 0 ? { height: slice.height, overflowX: 'visible', overflowY: 'clip' } : undefined}>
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
        <p className="text-sm text-muted-foreground">{plainText(removeRow?.description).slice(0, 80) || removeRow?.product?.trim().slice(0, 80) || 'This row'} will be removed from the proforma.</p>
      </Modal>
      <Modal
        isOpen={Boolean(saving || renaming || deleting)}
        onClose={() => {
          if (sectionBusy) return;
          setSaving(null);
          setRenaming(null);
          setDeleting(null);
        }}
        title={saving ? 'Save section for later' : renaming ? 'Rename saved section' : 'Delete saved section?'}
        size="sm"
        actions={
          <>
            <Button type="button" variant="outline" size="sm" disabled={sectionBusy} onClick={() => { setSaving(null); setRenaming(null); setDeleting(null); }}>Cancel</Button>
            <Button type="button" variant={deleting ? 'destructive' : 'default'} size="sm" disabled={sectionBusy || (!deleting && !sectionName.trim())} onClick={() => void runSectionAction()}>
              {sectionBusy ? 'Working…' : deleting ? 'Delete' : 'Save'}
            </Button>
          </>
        }
      >
        {deleting ? (
          <p className="text-sm text-muted-foreground">{deleting.name} will be removed from the saved sections. Sheets that already use it keep their copy.</p>
        ) : (
          <label className="flex flex-col gap-1 text-sm text-muted-foreground">
            Name
            <input
              autoFocus
              value={sectionName}
              maxLength={80}
              className="h-9 rounded-md border border-border bg-background px-2 text-sm text-foreground outline-none focus-visible:border-ring"
              onChange={(event) => setSectionName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void runSectionAction();
                }
              }}
            />
            {saving ? <span className="text-xs">Saved for this company. Use it on any proforma or invoice from the {saving.place === 'info' ? 'Info' : 'Add to the sheet'} panel.{saving.place === 'info' ? ' Labels are saved without their values.' : ''}</span> : null}
          </label>
        )}
      </Modal>
      {editor.pictureChrome}
      {suggest && !readOnly && searchMaterials ? createPortal(
        <div
          data-proforma-suggest=""
          role="listbox"
          className="fixed z-[80] max-h-72 overflow-y-auto rounded-md border border-border bg-popover py-1 text-sm text-popover-foreground shadow-lg"
          style={{ left: suggest.left, top: suggest.top, bottom: suggest.bottom, width: suggest.width }}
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
              onClick={() => pickMaterial(suggest.rowId, item, suggest.query)}
            >
              <span className="min-w-0">
                <span className="block truncate font-medium">{productLabel(item.material, suggest.query)}</span>
                <span className="block truncate text-[11px] text-muted-foreground">{visibleMaterialName(item.material)}</span>
              </span>
              <span className="shrink-0 text-[11px] text-muted-foreground">{item.material.unit}</span>
            </button>
          ))}
          {suggest.items.length === 0 ? <p className="px-3 py-1.5 text-muted-foreground">No material matches &ldquo;{suggest.query}&rdquo;</p> : null}
        </div>,
        window.document.body,
      ) : null}
    </div>
  );
}

