'use client';

import { useLayoutEffect, useRef, type CSSProperties } from 'react';

import { clipboardImage } from '@/components/sales/quotationPicture';
import { cleanPastedHtml, pastedPlainTextHtml } from '@/lib/sales/cleanPastedHtml';
import { plainText, sameRichText } from '@/lib/sales/quotationDocument';

import { caretAtEdge, caretOffset, normalizedHtml, placeCaret, removeBackward, selectionInside } from './caret';
import { paintFontSize } from './format';

export const CELL_EDGE_PX = 8;
export const ROW_EDGE_PX = 14;
export const MIN_CELL_WIDTH_PX = 28;
export const MIN_CELL_HEIGHT_PX = 22;
export const MAX_CELL_HEIGHT_PX = 520;

export function tableColumns(table: HTMLTableElement, count: number) {
  let group = table.querySelector('colgroup');
  if (!group) {
    group = table.ownerDocument.createElement('colgroup');
    table.insertBefore(group, table.firstChild);
  }
  while (group.children.length < count) {
    const col = table.ownerDocument.createElement('col');
    col.style.width = `${100 / count}%`;
    group.appendChild(col);
  }
  return [...group.querySelectorAll('col')];
}

export function cellEdges(cell: HTMLElement, point: { clientX: number; clientY: number }) {
  const rect = cell.getBoundingClientRect();
  return {
    rect,
    right: point.clientX >= rect.right - CELL_EDGE_PX && point.clientX <= rect.right + 3 && point.clientY >= rect.top && point.clientY <= rect.bottom,
    bottom: point.clientY >= rect.bottom - CELL_EDGE_PX && point.clientY <= rect.bottom + 3 && point.clientX >= rect.left && point.clientX <= rect.right,
  };
}

export function cellClip(cell: HTMLTableCellElement) {
  const first = cell.firstElementChild;
  if (first instanceof HTMLElement && first.classList.contains('quotation-cell-box') && cell.childNodes.length === 1) return first;
  const box = cell.ownerDocument.createElement('div');
  box.className = 'quotation-cell-box';
  while (cell.firstChild) box.appendChild(cell.firstChild);
  if (!box.childNodes.length) box.appendChild(cell.ownerDocument.createElement('br'));
  cell.appendChild(box);
  return box;
}

export function rowClipHeight(row: HTMLTableRowElement) {
  const box = row.cells[0]?.querySelector(':scope > .quotation-cell-box');
  if (box instanceof HTMLElement) {
    const styled = parseFloat(box.style.height);
    if (styled > 0) return styled;
  }
  return row.getBoundingClientRect().height;
}

export function setRowClipHeight(row: HTMLTableRowElement, height: number) {
  const next = Math.max(MIN_CELL_HEIGHT_PX, Math.min(MAX_CELL_HEIGHT_PX, Math.round(height)));
  row.style.height = `${next}px`;
  for (const cell of row.cells) {
    cell.style.height = `${next}px`;
    const box = cellClip(cell);
    box.style.height = `${next}px`;
    box.style.minHeight = `${next}px`;
  }
}

/** The border under a row is often hit on the next cell, or just below the table. */
export function rowBoundary(field: HTMLElement, x: number, y: number) {
  let best: { row: HTMLTableRowElement; distance: number } | null = null;
  for (const table of field.querySelectorAll<HTMLTableElement>('table.quotation-insert')) {
    for (const row of table.rows) {
      const rect = row.getBoundingClientRect();
      if (x < rect.left - 6 || x > rect.right + 6) continue;
      const distance = Math.abs(rect.bottom - y);
      if (distance > ROW_EDGE_PX) continue;
      if (!best || distance < best.distance) best = { row, distance };
    }
  }
  return best?.row ?? null;
}

export function RichText({
  value,
  onChange,
  readOnly,
  className,
  style,
  onFocusField,
  allowTable = false,
}: {
  value: string;
  onChange?: (value: string) => void;
  readOnly?: boolean;
  className?: string;
  style?: CSSProperties;
  onFocusField?: (element: HTMLElement) => void;
  allowTable?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const emitted = useRef(value || '');
  const caret = useRef<number | null>(null);
  const resizingCell = useRef(false);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const next = value || '';
    const focused = window.document.activeElement === node;
    if (normalizedHtml(node.innerHTML) === normalizedHtml(next)) {
      if (!focused || caret.current == null) return;
      const selection = window.getSelection();
      if (selection?.rangeCount && node.contains(selection.anchorNode)) return;
      placeCaret(node, caret.current);
      return;
    }
    // While typing, the browser owns this DOM. Rewriting it clears the caret.
    // Only put the text back when a re-render wiped the field.
    if (focused && emitted.current === next) {
      if (normalizedHtml(node.innerHTML) !== '') return;
      const offset = caret.current;
      node.innerHTML = next;
      if (offset != null) placeCaret(node, offset);
      return;
    }
    node.innerHTML = next;
    paintFontSize(node, null, '11', true);
    const cleaned = node.innerHTML;
    emitted.current = cleaned;
    if (!sameRichText(cleaned, next)) onChange?.(cleaned);
    if (focused) {
      node.focus();
      placeCaret(node, caret.current ?? node.textContent?.length ?? 0);
    }
  }, [value]);

  function rememberCaret() {
    const node = ref.current;
    if (!node) return;
    caret.current = caretOffset(node);
  }

  function commitField() {
    const field = ref.current;
    if (!field) return;
    paintFontSize(field, null, '11', true);
    const html = field.innerHTML;
    emitted.current = html;
    rememberCaret();
    onChange?.(html);
  }

  /**
   * Tab and Shift+Tab work as in Word: in a table they move to the next or previous cell; in a list or at the
   * start of a line they indent or outdent the paragraph; inside a line Tab puts in a tab's worth of space.
   */
  function indentWithTab(back: boolean) {
    const field = ref.current;
    if (!field || !selectionInside(field)) return false;
    const selection = window.getSelection();
    const anchor = selection?.anchorNode ?? null;
    const element = anchor instanceof Element ? anchor : anchor?.parentElement ?? null;
    if (!selection || !element) return false;
    const cell = element.closest('td, th');
    if (cell instanceof HTMLElement && field.contains(cell)) {
      const cells = [...(cell.closest('table')?.querySelectorAll<HTMLElement>('td, th') ?? [])];
      const target = cells[cells.indexOf(cell) + (back ? -1 : 1)];
      if (target) {
        const range = window.document.createRange();
        range.selectNodeContents(target);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      return true;
    }
    const block = element.closest('li, p, h1, h2, h3, blockquote, div');
    const line = block instanceof HTMLElement && field.contains(block) ? block : field;
    const before = window.document.createRange();
    before.selectNodeContents(line);
    if (selection.rangeCount) before.setEnd(selection.getRangeAt(0).startContainer, selection.getRangeAt(0).startOffset);
    const atLineStart = selection.isCollapsed && before.toString() === '';
    const inList = Boolean(element.closest('li')) && field.contains(element.closest('li'));
    window.document.execCommand('styleWithCSS', false, 'true');
    if (back) window.document.execCommand('outdent');
    else if (inList || atLineStart || !selection.isCollapsed) window.document.execCommand('indent');
    else window.document.execCommand('insertText', false, '\u00a0\u00a0\u00a0\u00a0');
    commitField();
    return true;
  }

  function insertPastedHtml(html: string) {
    const field = ref.current;
    if (!field) return;
    field.focus();
    const selection = window.getSelection();
    if (selection && selection.rangeCount > 0 && !field.contains(selection.getRangeAt(0).commonAncestorContainer)) {
      const range = window.document.createRange();
      range.selectNodeContents(field);
      range.collapse(false);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    const before = field.innerHTML;
    let inserted = false;
    try {
      inserted = window.document.execCommand('insertHTML', false, html);
    } catch {
      inserted = false;
    }
    if (!inserted && selection?.rangeCount) {
      const range = selection.getRangeAt(0);
      if (field.contains(range.commonAncestorContainer)) {
        range.deleteContents();
        const holder = window.document.createElement('div');
        holder.innerHTML = html;
        const fragment = window.document.createDocumentFragment();
        let last: ChildNode | null = null;
        while (holder.firstChild) {
          last = holder.firstChild;
          fragment.appendChild(last);
        }
        range.insertNode(fragment);
        if (last) {
          range.setStartAfter(last);
          range.collapse(true);
          selection.removeAllRanges();
          selection.addRange(range);
        }
      }
    }
    if (field.innerHTML === before) return;
    commitField();
  }

  return (
    <div
      ref={ref}
      role="textbox"
      aria-multiline="true"
      contentEditable={!readOnly}
      data-allow-table={allowTable ? 'true' : undefined}
      suppressContentEditableWarning
      style={style}
      className={`quotation-rich min-h-[1.25rem] outline-none ${allowTable ? '' : 'whitespace-pre-wrap'} ${readOnly ? '' : 'rounded-sm focus:bg-sky-50/80 focus:outline focus:outline-1 focus:outline-sky-400'} ${className ?? ''}`}
      onFocus={(event) => onFocusField?.(event.currentTarget)}
      onPaste={(event) => {
        if (readOnly) return;
        const data = event.clipboardData;
        if (!data || clipboardImage(data)) return;
        event.preventDefault();
        event.stopPropagation();
        const html = data.getData('text/html');
        const plain = data.getData('text/plain');
        let next = html ? cleanPastedHtml(html, allowTable) : '';
        if (!plainText(next)) next = pastedPlainTextHtml(plain);
        if (!next) return;
        insertPastedHtml(next);
      }}
      onBeforeInput={(event) => {
        const inputType = event.nativeEvent.inputType;
        if (inputType === 'historyUndo' || inputType === 'historyRedo') event.preventDefault();
      }}
      onKeyDown={(event) => {
        if (readOnly || event.altKey || event.nativeEvent.isComposing) return;
        if ((event.ctrlKey || event.metaKey) && (event.key === 'z' || event.key === 'Z' || event.key === 'y' || event.key === 'Y')) {
          event.preventDefault();
        }
        if (event.key === 'Tab' && !event.ctrlKey && !event.metaKey) {
          if (indentWithTab(event.shiftKey)) event.preventDefault();
          return;
        }
        if (event.key !== 'Backspace' && event.key !== 'Delete') return;
        const node = ref.current;
        if (!node || !selectionInside(node)) return;
        const direction = event.key === 'Backspace' ? 'backward' : 'forward';
        const selection = window.getSelection();
        if (selection?.isCollapsed && caretAtEdge(node, direction === 'backward' ? 'start' : 'end')) {
          event.preventDefault();
          return;
        }
        if (direction === 'forward') return;
        event.preventDefault();
        removeBackward(node, event.ctrlKey || event.metaKey);
      }}
      onPointerMove={(event) => {
        const root = ref.current;
        if (!allowTable || readOnly || !root || resizingCell.current) return;
        const target = event.target;
        if (!(target instanceof Node) || !root.contains(target)) {
          root.style.cursor = '';
          return;
        }
        const heightRow = rowBoundary(root, event.clientX, event.clientY);
        const cell = target instanceof Element ? target.closest('td, th') : null;
        const edges = cell instanceof HTMLTableCellElement && root.contains(cell) ? cellEdges(cell, event) : null;
        root.style.cursor = heightRow && edges?.right ? 'nwse-resize' : heightRow ? 'row-resize' : edges?.right ? 'col-resize' : '';
      }}
      onPointerLeave={() => {
        if (!resizingCell.current && ref.current) ref.current.style.cursor = '';
      }}
      onPointerDown={(event) => {
        if (!allowTable || readOnly || event.button !== 0) return;
        const field = ref.current;
        const target = event.target;
        if (!field || !(target instanceof Node) || !field.contains(target)) return;
        const heightRow = rowBoundary(field, event.clientX, event.clientY);
        const cell = target instanceof Element ? target.closest('td, th') : null;
        const inCell = cell instanceof HTMLTableCellElement && field.contains(cell) ? cell : null;
        const edges = inCell ? cellEdges(inCell, event) : null;
        if (!heightRow && !edges?.right) return;
        const table = (heightRow ?? inCell)?.closest('table');
        if (!(table instanceof HTMLTableElement)) return;
        const activeField = field;
        const activeTable = table;
        event.preventDefault();
        event.stopPropagation();
        resizingCell.current = true;
        field.style.cursor = heightRow && edges?.right ? 'nwse-resize' : heightRow ? 'row-resize' : 'col-resize';
        const index = inCell && inCell.parentElement ? [...inCell.parentElement.children].indexOf(inCell) : -1;
        const columnCount = inCell?.parentElement?.children.length ?? 0;
        const last = index >= 0 && index === columnCount - 1;
        const startX = event.clientX;
        const startY = event.clientY;
        const startHeight = heightRow ? rowClipHeight(heightRow) : 0;
        const tableWidth = table.getBoundingClientRect().width || 1;
        const fieldWidth = field.getBoundingClientRect().width || 1;
        const startTable = table.getBoundingClientRect().width;
        const resizeTable = Boolean(edges?.right && (last || columnCount === 1));
        const pair = edges?.right && !resizeTable ? index : -1;
        const cols = pair >= 0 ? tableColumns(table, columnCount) : [];
        const startCol = pair >= 0 ? (edges?.rect.width ?? 0) : 0;
        const neighbor = pair >= 0 && inCell?.parentElement?.children[pair + 1] instanceof HTMLElement
          ? inCell.parentElement.children[pair + 1].getBoundingClientRect().width
          : 0;
        function move(moveEvent: PointerEvent) {
          if (heightRow) setRowClipHeight(heightRow, startHeight + (moveEvent.clientY - startY));
          if (pair >= 0 && cols[pair] && cols[pair + 1]) {
            let width = startCol + (moveEvent.clientX - startX);
            let other = neighbor - (moveEvent.clientX - startX);
            if (width < MIN_CELL_WIDTH_PX) {
              other -= MIN_CELL_WIDTH_PX - width;
              width = MIN_CELL_WIDTH_PX;
            }
            if (other < MIN_CELL_WIDTH_PX) {
              width -= MIN_CELL_WIDTH_PX - other;
              other = MIN_CELL_WIDTH_PX;
            }
            cols[pair].style.width = `${(width / tableWidth) * 100}%`;
            cols[pair + 1].style.width = `${(other / tableWidth) * 100}%`;
          }
          if (resizeTable) {
            const next = Math.min(fieldWidth, Math.max(fieldWidth * 0.25, startTable + (moveEvent.clientX - startX)));
            activeTable.style.width = `${Math.round((next / fieldWidth) * 1000) / 10}%`;
          }
        }
        function up() {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
          resizingCell.current = false;
          activeField.style.cursor = '';
          const html = ref.current?.innerHTML ?? '';
          emitted.current = html;
          onChange?.(html);
        }
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      }}
      onInput={(event) => {
        const inputType = event.nativeEvent instanceof InputEvent ? event.nativeEvent.inputType : '';
        if (inputType === 'historyUndo' || inputType === 'historyRedo') return;
        const field = event.currentTarget;
        paintFontSize(field, null, '11', true);
        const html = field.innerHTML;
        emitted.current = html;
        rememberCaret();
        onChange?.(html);
      }}
    />
  );
}
