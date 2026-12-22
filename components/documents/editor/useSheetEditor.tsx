'use client';

/**
 * Editing machinery shared by A4 document sheets: the Word-style toolbar, undo/redo, pictures,
 * and A4 page packing. Taken from QuotationSheet (which keeps its own copy for now) so the proforma
 * and invoice sheets behave the same way.
 */
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import toast from 'react-hot-toast';

import {
  PictureChrome,
  clipboardImage,
  findPicture,
  pictureFromPointer,
  pictureIsPositioned,
  pictureMarkup,
  pictureSource,
  readPicture,
  writePicture,
  type PictureAnchor,
  type PictureLayout,
} from '@/components/sales/quotationPicture';
import { caretOffset, placeCaret } from '@/components/documents/editor/caret';
import { FormatControls } from '@/components/documents/editor/FormatControls';
import { DEFAULT_MARKS, readMarks, runFormatCommand, sameMarks, type FormatMarks } from '@/components/documents/editor/format';
import { fallbackPages, packPages, pagesMatchBlocks, samePagePlan, type PageSlice } from '@/components/documents/editor/pagination';

const HISTORY_LIMIT = 80;

/** The Word keyboard shortcut a key press stands for, as an editor command and its value. */
function wordShortcut(event: KeyboardEvent): [string, string?] | null {
  const code = event.code;
  const key = event.key.toLowerCase();
  const is = (letter: string) => code === `Key${letter.toUpperCase()}` || key === letter;
  if (event.shiftKey) {
    if (code === 'Period' || key === '>') return ['fontStep', 'up'];
    if (code === 'Comma' || key === '<') return ['fontStep', 'down'];
    if (is('x')) return ['strikeThrough'];
    if (is('l')) return ['insertUnorderedList'];
    if (code === 'Equal' || key === '+') return ['superscript'];
    return null;
  }
  if (is('b')) return ['bold'];
  if (is('i')) return ['italic'];
  if (is('u')) return ['underline'];
  if (is('l')) return ['justifyLeft'];
  if (is('e')) return ['justifyCenter'];
  if (is('r')) return ['justifyRight'];
  if (is('j')) return ['justifyFull'];
  if (code === 'BracketRight' || key === ']') return ['fontStep', 'up'];
  if (code === 'BracketLeft' || key === '[') return ['fontStep', 'down'];
  if (code === 'Equal' || key === '=') return ['subscript'];
  if (code === 'Space' || key === ' ') return ['removeFormat'];
  return null;
}

export function useSheetEditor<D>({
  document,
  onChange,
  readOnly,
  blockIds,
  normalize,
  layoutKey,
}: {
  document: D;
  onChange?: (document: D) => void;
  readOnly: boolean;
  /** Ids of the [data-break] blocks in page order. 'header' always stays on page one. */
  blockIds: string[];
  /** Runs on every change before onChange, such as keeping the in-words line in step. */
  normalize?: (document: D) => D;
  /** Anything outside the document that changes the layout, such as a number shown in the header. */
  layoutKey?: string;
}) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const richField = useRef<HTMLElement | null>(null);
  const savedRange = useRef<Range | null>(null);
  const [marks, setMarks] = useState<FormatMarks>(DEFAULT_MARKS);
  const [highlight, setHighlight] = useState('#ffff00');
  const [fontColor, setFontColor] = useState('#c00000');
  const [tableReady, setTableReady] = useState(false);
  const [pictureReady, setPictureReady] = useState(false);
  /** Where the small format bar sits: just above the selected text. Null when nothing is selected. */
  const [bubble, setBubble] = useState<{ top: number; left: number } | null>(null);
  const [pictureId, setPictureId] = useState<string | null>(null);
  const pictureNode = useRef<HTMLImageElement | null>(null);
  const [layoutOpen, setLayoutOpen] = useState(false);
  const [pictureMore, setPictureMore] = useState(false);
  const [pictureBox, setPictureBox] = useState<{ top: number; left: number; width: number; height: number } | null>(null);
  const insertPictureRef = useRef<(file: File) => Promise<void>>(async () => {});
  const commitPictureRef = useRef<(node: HTMLElement) => void>(() => {});
  const undoStack = useRef<D[]>([]);
  const redoStack = useRef<D[]>([]);
  const historyBurst = useRef<{ key: string; at: number } | null>(null);
  const [historyCounts, setHistoryCounts] = useState({ undo: 0, redo: 0 });
  const documentRef = useRef(document);
  const undoEditRef = useRef<() => void>(() => {});
  const redoEditRef = useRef<() => void>(() => {});
  const formatKeyRef = useRef<(command: string, value?: string) => void>(() => {});
  documentRef.current = document;
  const caretHold = useRef<{ blockId: string; fieldIndex: number; offset: number } | null>(null);
  const [pagesOfIds, setPagesOfIds] = useState<PageSlice[][] | null>(null);
  const [layoutNonce, setLayoutNonce] = useState(0);
  /** Plans tried for the same content, so packing can never swing between two plans forever. */
  const planTrail = useRef<{ cause: unknown[]; swaps: number }>({ cause: [], swaps: 0 });

  function update(next: D) {
    onChange?.(normalize ? normalize(next) : next);
  }

  function noteHistory() {
    const undo = undoStack.current.length;
    const redo = redoStack.current.length;
    setHistoryCounts((current) => (current.undo === undo && current.redo === redo ? current : { undo, redo }));
  }

  /** One undo step for a whole action, such as adding a row or moving a section. */
  function pushHistory() {
    historyBurst.current = null;
    undoStack.current.push(structuredClone(documentRef.current));
    if (undoStack.current.length > HISTORY_LIMIT) undoStack.current.shift();
    redoStack.current = [];
    noteHistory();
  }

  /** Groups a short run of typing in one field into a single undo step. */
  function editHistory(key: string) {
    const now = Date.now();
    const burst = historyBurst.current;
    if (burst && burst.key === key && now - burst.at < 1000) {
      burst.at = now;
      return;
    }
    undoStack.current.push(structuredClone(documentRef.current));
    if (undoStack.current.length > HISTORY_LIMIT) undoStack.current.shift();
    redoStack.current = [];
    historyBurst.current = { key, at: now };
    noteHistory();
  }

  /** A typed change: grouped with the typing around it. */
  function edit(next: D, key: string) {
    editHistory(key);
    update(next);
  }

  /** A whole action: its own undo step. */
  function act(next: D) {
    pushHistory();
    update(next);
  }

  function undoEdit() {
    const previous = undoStack.current.pop();
    if (!previous) return;
    historyBurst.current = null;
    redoStack.current.push(structuredClone(documentRef.current));
    noteHistory();
    update(previous);
  }

  function redoEdit() {
    const next = redoStack.current.pop();
    if (!next) return;
    historyBurst.current = null;
    undoStack.current.push(structuredClone(documentRef.current));
    noteHistory();
    update(next);
  }

  undoEditRef.current = undoEdit;
  formatKeyRef.current = (command, value) => {
    prepareFormat();
    applyCommand(command, value);
  };
  redoEditRef.current = redoEdit;

  const pages = pagesMatchBlocks(pagesOfIds, blockIds) && pagesOfIds ? pagesOfIds : fallbackPages(blockIds);

  useEffect(() => {
    if (readOnly) return;
    const root = window.document.documentElement;
    const count = Number(root.dataset.quotationEditing || '0') + 1;
    root.dataset.quotationEditing = String(count);
    root.classList.add('quotation-editing');
    return () => {
      const next = Number(root.dataset.quotationEditing || '1') - 1;
      if (next <= 0) {
        delete root.dataset.quotationEditing;
        root.classList.remove('quotation-editing');
      } else {
        root.dataset.quotationEditing = String(next);
      }
    };
  }, [readOnly]);

  useEffect(() => {
    function remember() {
      const selection = window.getSelection();
      const pad = sheetRef.current;
      if (!selection?.rangeCount || !pad) {
        setBubble(null);
        setPictureReady(false);
        return;
      }
      const node = selection.anchorNode;
      const element = node instanceof Element ? node : node?.parentElement ?? null;
      const editable = element?.closest('[contenteditable="true"]');
      if (!node || !pad.contains(node) || !(editable instanceof HTMLElement) || !pad.contains(editable)) {
        setBubble(null);
        setTableReady(false);
        setPictureReady(false);
        return;
      }
      if (editable.closest('[data-slice-mirror]')) return;
      const rect = selection.isCollapsed ? null : selection.getRangeAt(0).getBoundingClientRect();
      setBubble(rect && (rect.width || rect.height) ? { top: Math.max(8, rect.top - 8), left: rect.left + rect.width / 2 } : null);
      savedRange.current = selection.getRangeAt(0).cloneRange();
      richField.current = editable;
      setTableReady(editable.dataset.allowTable === 'true');
      setPictureReady(true);
      const nextMarks = readMarks(element);
      setMarks((current) => (sameMarks(current, nextMarks) ? current : nextMarks));
    }
    let shortcutTaken = false;
    function shortcutHost(event: Event) {
      const sheet = sheetRef.current;
      if (!sheet) return null;
      const nodes = [event.target, window.document.activeElement];
      for (const node of nodes) {
        if (!(node instanceof Element) || !sheet.contains(node)) continue;
        if (node.closest('[role="dialog"]')) return null;
        const field = node.closest('input, textarea, [contenteditable="true"]');
        if (field instanceof HTMLElement && !field.closest('article')) return null;
        return node;
      }
      return null;
    }
    function runShortcut(kind: 'undo' | 'redo') {
      if (shortcutTaken) return;
      shortcutTaken = true;
      queueMicrotask(() => {
        shortcutTaken = false;
      });
      if (kind === 'undo') undoEditRef.current();
      else redoEditRef.current();
    }
    function onKey(event: KeyboardEvent) {
      if (event.altKey || event.isComposing || !(event.ctrlKey || event.metaKey)) return;
      const code = event.code;
      const key = event.key.toLowerCase();
      // Word's shortcuts while typing in the sheet. Taken here so the browser's and the page's own
      // (Ctrl+B opens or closes the sidebar, Ctrl+R reloads) do not fire while the user is writing.
      const shortcut = wordShortcut(event);
      if (shortcut) {
        const host = shortcutHost(event);
        if (!host?.closest('[contenteditable="true"]')) return;
        event.preventDefault();
        event.stopPropagation();
        formatKeyRef.current(shortcut[0], shortcut[1]);
        return;
      }
      const redo = code === 'KeyY' || key === 'y' || ((code === 'KeyZ' || key === 'z') && event.shiftKey);
      const undo = (code === 'KeyZ' || key === 'z') && !event.shiftKey;
      if (!undo && !redo) return;
      if (!shortcutHost(event)) return;
      event.preventDefault();
      event.stopPropagation();
      runShortcut(undo ? 'undo' : 'redo');
    }
    function onBeforeInput(event: Event) {
      if (!(event instanceof InputEvent)) return;
      const kind = event.inputType === 'historyUndo' ? 'undo' : event.inputType === 'historyRedo' ? 'redo' : null;
      if (!kind || !shortcutHost(event)) return;
      event.preventDefault();
      event.stopPropagation();
      runShortcut(kind);
    }
    window.document.addEventListener('selectionchange', remember);
    window.addEventListener('scroll', remember, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('beforeinput', onBeforeInput, true);
    return () => {
      window.document.removeEventListener('selectionchange', remember);
      window.removeEventListener('scroll', remember, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('beforeinput', onBeforeInput, true);
    };
  }, []);

  const blockKey = blockIds.join('|');
  useLayoutEffect(() => {
    const current = sheetRef.current;
    if (!current) return;
    const flowPages = packPages(current, blockIds);
    const cause = [blockKey, document, layoutNonce, layoutKey];
    const trail = planTrail.current;
    if (cause.some((value, index) => value !== trail.cause[index])) {
      trail.cause = cause;
      trail.swaps = 0;
    }
    setPagesOfIds((currentPages) => {
      const plan = flowPages.length ? flowPages : fallbackPages(blockIds);
      if (samePagePlan(currentPages, plan)) return currentPages;
      // A few repacks settle any layout. More than that for the same content means a block sits
      // on a page edge and the plan swings back and forth: stop on the plan with more pages.
      trail.swaps += 1;
      if (trail.swaps > 8 && currentPages && currentPages.length >= plan.length) return currentPages;
      const active = window.document.activeElement;
      if (active instanceof HTMLElement && current.contains(active) && active.isContentEditable) {
        const host = active.closest<HTMLElement>('[data-block], [data-break]');
        const blockId = host?.dataset.block || host?.dataset.break || '';
        const fields = host ? [...host.querySelectorAll<HTMLElement>('.quotation-rich')] : [];
        const fieldIndex = fields.indexOf(active);
        const offset = caretOffset(active);
        if (blockId && fieldIndex >= 0 && offset != null) caretHold.current = { blockId, fieldIndex, offset };
      }
      return plan;
    });
    // blockIds is read through blockKey so a new array with the same ids does not repack.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blockKey, document, layoutNonce, pagesOfIds, layoutKey]);

  useLayoutEffect(() => {
    const hold = caretHold.current;
    const root = sheetRef.current;
    if (!hold || !root) return;
    caretHold.current = null;
    const selector = `[data-block="${CSS.escape(hold.blockId)}"], [data-break="${CSS.escape(hold.blockId)}"]`;
    const hosts = [...root.querySelectorAll<HTMLElement>(selector)];
    const firstField = hosts[0]?.querySelectorAll<HTMLElement>('.quotation-rich')[hold.fieldIndex];
    if (firstField && window.document.activeElement === firstField) return;
    for (const host of hosts) {
      const field = host.querySelectorAll<HTMLElement>('.quotation-rich')[hold.fieldIndex];
      if (!field) continue;
      field.focus({ preventScroll: true });
      placeCaret(field, hold.offset);
      const range = window.getSelection()?.rangeCount ? window.getSelection()?.getRangeAt(0) : null;
      const rect = range?.getBoundingClientRect();
      const clip = host.querySelector<HTMLElement>('[data-slice-clip]');
      if (!rect || !clip) return;
      const box = clip.getBoundingClientRect();
      if (rect.height === 0 || (rect.top >= box.top - 4 && rect.bottom <= box.bottom + 4)) return;
    }
  }, [pagesOfIds]);

  useEffect(() => {
    const root = sheetRef.current;
    if (!root) return;
    const onFocusOut = (event: FocusEvent) => {
      const next = event.relatedTarget;
      if (next instanceof Node && root.contains(next)) return;
      setLayoutNonce((value) => value + 1);
    };
    root.addEventListener('focusout', onFocusOut);
    return () => root.removeEventListener('focusout', onFocusOut);
  }, []);

  useEffect(() => {
    if (readOnly) return;
    function onPointerDown(event: PointerEvent) {
      if (event.button !== 0) return;
      const target = event.target;
      if (!(target instanceof Element) || !sheetRef.current) return;
      if (target.closest('.quotation-picture-chrome, .quotation-format')) return;
      const img = pictureFromPointer(sheetRef.current, event);
      if (!img) {
        pictureNode.current = null;
        setPictureId(null);
        setLayoutOpen(false);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const id = img.dataset.id || '';
      if (!id) return;
      pictureNode.current = img;
      setPictureId(id);
      setLayoutOpen(true);
      const field = img.closest('[contenteditable="true"]');
      if (field instanceof HTMLElement) richField.current = field;
      const settings = readPicture(img);
      if (!pictureIsPositioned(settings.layout, settings.anchor)) return;
      const startX = event.clientX;
      const startY = event.clientY;
      const originX = settings.x;
      const originY = settings.y;
      const picture = img;
      let moved = false;
      function move(moveEvent: PointerEvent) {
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;
        if (!moved && Math.hypot(dx, dy) < 3) return;
        moved = true;
        const x = Math.min(900, Math.max(-80, Math.round(originX + dx)));
        const y = Math.min(1400, Math.max(-80, Math.round(originY + dy)));
        writePicture(picture, { ...readPicture(picture), x, y });
        const rect = picture.getBoundingClientRect();
        setPictureBox({ top: rect.top, left: rect.left, width: rect.width, height: rect.height });
      }
      function up() {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        if (moved) commitPictureRef.current(picture);
      }
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    }
    function onPaste(event: ClipboardEvent) {
      const file = clipboardImage(event.clipboardData);
      if (!file) return;
      const target = event.target;
      if (!(target instanceof Element) || !sheetRef.current?.contains(target)) return;
      const field = target.closest('[contenteditable="true"]');
      if (!(field instanceof HTMLElement)) return;
      event.preventDefault();
      richField.current = field;
      const selection = window.getSelection();
      if (selection?.rangeCount && field.contains(selection.anchorNode)) savedRange.current = selection.getRangeAt(0).cloneRange();
      void insertPictureRef.current(file);
    }
    function onKey(event: KeyboardEvent) {
      if (!pictureId) return;
      if (event.key === 'Escape') {
        const target = event.target;
        if (target instanceof Element && target.closest('.fixed.inset-0')) return;
        setPictureId(null);
        setLayoutOpen(false);
        return;
      }
      if (!layoutOpen || (event.key !== 'Delete' && event.key !== 'Backspace')) return;
      const target = event.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || (target instanceof HTMLElement && target.isContentEditable)) return;
      const img = findPicture(sheetRef.current, pictureId, pictureNode.current);
      const field = img?.closest('[contenteditable="true"]');
      if (!img || !(field instanceof HTMLElement)) return;
      event.preventDefault();
      img.remove();
      commitPictureRef.current(field);
      setPictureId(null);
      setLayoutOpen(false);
      setPictureBox(null);
    }
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('paste', onPaste);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('keydown', onKey);
    };
  }, [layoutOpen, pictureId, readOnly]);

  useLayoutEffect(() => {
    if (readOnly || !pictureId) {
      setPictureBox(null);
      return;
    }
    let frame = 0;
    let tries = 0;
    function measure() {
      const img = findPicture(sheetRef.current, pictureId, pictureNode.current);
      if (!img) {
        const pending = sheetRef.current?.innerHTML.includes(`data-id="${pictureId}"`) ?? false;
        if (!pending) {
          setPictureId(null);
          setLayoutOpen(false);
        }
        return;
      }
      const rect = img.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) {
        if (tries < 10) {
          tries += 1;
          frame = window.requestAnimationFrame(measure);
        }
        return;
      }
      const next = { top: Math.round(rect.top), left: Math.round(rect.left), width: Math.round(rect.width), height: Math.round(rect.height) };
      setPictureBox((current) => (current && current.top === next.top && current.left === next.left && current.width === next.width && current.height === next.height ? current : next));
    }
    measure();
    frame = window.requestAnimationFrame(measure);
    const img = findPicture(sheetRef.current, pictureId, pictureNode.current);
    img?.addEventListener('load', measure);
    window.addEventListener('scroll', measure, true);
    window.addEventListener('resize', measure);
    return () => {
      window.cancelAnimationFrame(frame);
      img?.removeEventListener('load', measure);
      window.removeEventListener('scroll', measure, true);
      window.removeEventListener('resize', measure);
    };
  }, [document, pictureId, readOnly]);

  function prepareFormat() {
    const selection = window.getSelection();
    const pad = sheetRef.current;
    if (!selection?.rangeCount || !pad) return;
    const node = selection.anchorNode;
    const element = node instanceof Element ? node : node?.parentElement ?? null;
    const editable = element?.closest('[contenteditable="true"]');
    if (!node || !pad.contains(node) || !(editable instanceof HTMLElement)) return;
    savedRange.current = selection.getRangeAt(0).cloneRange();
    richField.current = editable;
  }

  function applyCommand(command: string, value?: string) {
    historyBurst.current = null;
    const field = richField.current;
    field?.focus();
    const selection = window.getSelection();
    if (savedRange.current && selection) {
      selection.removeAllRanges();
      selection.addRange(savedRange.current);
    }
    const applied = runFormatCommand(field, command, value, savedRange.current);
    if (command === 'hiliteColor' && value && value !== 'transparent') setHighlight(value);
    if (command === 'foreColor' && value) setFontColor(value);
    field?.dispatchEvent(new Event('input', { bubbles: true }));
    const nextSelection = window.getSelection();
    if (nextSelection?.rangeCount) {
      savedRange.current = nextSelection.getRangeAt(0).cloneRange();
      const anchor = nextSelection.anchorNode;
      const anchorElement = anchor instanceof Element ? anchor : anchor?.parentElement ?? null;
      if (anchorElement) setMarks(readMarks(anchorElement));
    }
    return applied;
  }

  function format(command: string, value?: string) {
    if (command === 'undo') {
      undoEdit();
      return;
    }
    if (command === 'redo') {
      redoEdit();
      return;
    }
    applyCommand(command, value);
  }

  function insertTable(rows: number, cols: number) {
    const field = richField.current;
    if (!field || field.dataset.allowTable !== 'true') return;
    const safeRows = Math.min(5, Math.max(1, rows));
    const safeCols = Math.min(5, Math.max(1, cols));
    const cells = '<td><br></td>'.repeat(safeCols);
    const body = `<tr>${cells}</tr>`.repeat(safeRows);
    const share = (100 / safeCols).toFixed(2);
    const columnMarkup = `<col style="width:${share}%" />`.repeat(safeCols);
    applyCommand('insertHTML', `<table class="quotation-insert"><colgroup>${columnMarkup}</colgroup><tbody>${body}</tbody></table>`);
  }

  function commitPicture(node: HTMLElement) {
    const field = node instanceof HTMLImageElement ? node.closest('[contenteditable="true"]') : node;
    if (!(field instanceof HTMLElement) || !field.isContentEditable) return;
    historyBurst.current = null;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    if (!(node instanceof HTMLImageElement) || !node.isConnected) return;
    const rect = node.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    setPictureBox({ top: rect.top, left: rect.left, width: rect.width, height: rect.height });
  }

  function changePicture(patch: { layout?: PictureLayout; anchor?: PictureAnchor; width?: number; x?: number; y?: number }) {
    const img = findPicture(sheetRef.current, pictureId, pictureNode.current);
    if (!img) return;
    const current = readPicture(img);
    let layout = patch.layout ?? current.layout;
    let anchor = patch.anchor ?? current.anchor;
    if (patch.anchor === 'page' && layout === 'inline') layout = 'square';
    if (layout === 'inline') anchor = 'text';
    let x = patch.x ?? current.x;
    let y = patch.y ?? current.y;
    const wasPositioned = pictureIsPositioned(current.layout, current.anchor);
    const nextPositioned = pictureIsPositioned(layout, anchor);
    if (nextPositioned && !wasPositioned && patch.x == null && patch.y == null) {
      const field = img.closest('.quotation-rich');
      if (field instanceof HTMLElement) {
        const imgRect = img.getBoundingClientRect();
        const fieldRect = field.getBoundingClientRect();
        x = Math.min(900, Math.max(-80, Math.round(imgRect.left - fieldRect.left)));
        y = Math.min(1400, Math.max(-80, Math.round(imgRect.top - fieldRect.top)));
      }
    }
    if (!nextPositioned) {
      x = 0;
      y = 0;
    }
    const width = patch.width ?? current.width;
    writePicture(img, { id: current.id, layout, anchor, width: Math.min(420, Math.max(40, width)), x, y });
    commitPicture(img);
  }

  function previewPictureWidth(width: number) {
    const img = findPicture(sheetRef.current, pictureId, pictureNode.current);
    if (!img) return;
    const current = readPicture(img);
    writePicture(img, { ...current, width: Math.min(420, Math.max(40, Math.round(width))) });
  }

  function removePicture() {
    const img = findPicture(sheetRef.current, pictureId, pictureNode.current);
    if (!img) return;
    const field = img.closest('[contenteditable="true"]');
    img.remove();
    if (field instanceof HTMLElement) commitPicture(field);
    setPictureId(null);
    setLayoutOpen(false);
    setPictureBox(null);
  }

  async function insertPicture(file: File) {
    const field = richField.current;
    if (!field || !sheetRef.current?.contains(field)) {
      toast.error('Click in the text, then insert a picture');
      return;
    }
    let source: { src: string; width: number };
    try {
      source = await pictureSource(file);
    } catch (error) {
      toast.error(error instanceof Error && error.message === 'large' ? 'That picture is too large' : 'Choose a PNG, JPG, WEBP, or GIF picture');
      return;
    }
    if (!savedRange.current) {
      const range = window.document.createRange();
      range.selectNodeContents(field);
      range.collapse(false);
      savedRange.current = range;
    }
    const id = crypto.randomUUID();
    const applied = applyCommand('insertHTML', pictureMarkup(id, source.src, source.width));
    if (!applied) {
      toast.error('Click in the text, then insert a picture');
      return;
    }
    setPictureId(id);
    setLayoutOpen(true);
  }

  function resizePicture(event: ReactPointerEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();
    const img = findPicture(sheetRef.current, pictureId, pictureNode.current);
    if (!img) return;
    const picture = img;
    const startX = event.clientX;
    const start = readPicture(picture).width;
    function move(moveEvent: PointerEvent) {
      writePicture(picture, { ...readPicture(picture), width: Math.min(420, Math.max(40, Math.round(start + (moveEvent.clientX - startX)))) });
      const rect = picture.getBoundingClientRect();
      setPictureBox({ top: rect.top, left: rect.left, width: rect.width, height: rect.height });
    }
    function up() {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      commitPicture(picture);
    }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  insertPictureRef.current = insertPicture;
  commitPictureRef.current = commitPicture;

  const selectedPicture = pictureId ? findPicture(sheetRef.current, pictureId, pictureNode.current) : null;
  const pictureSettings = selectedPicture ? readPicture(selectedPicture) : null;

  const toolbar: ReactNode = readOnly ? null : (
    <>
    {bubble ? (
      <div
        className="quotation-bubble quotation-format quotation-edit-only fixed z-50 flex max-w-[calc(100vw-1rem)] -translate-x-1/2 -translate-y-full flex-wrap items-center gap-1 rounded-lg border p-1 shadow-lg"
        style={{ top: bubble.top, left: bubble.left }}
        onMouseDown={(event) => {
          const target = event.target;
          if (target instanceof Element && target.closest('select, option, input, textarea')) return;
          event.preventDefault();
        }}
      >
        <FormatControls variant="compact" marks={marks} highlight={highlight} fontColor={fontColor} onFormat={format} onPrepare={prepareFormat} />
      </div>
    ) : null}
    <div className="quotation-format quotation-edit-only sticky top-0 z-30 mb-2 max-w-full rounded-md border px-1.5 py-1 shadow-sm">
      <FormatControls
        variant="full"
        marks={marks}
        highlight={highlight}
        fontColor={fontColor}
        onFormat={format}
        onPrepare={prepareFormat}
        canUndo={historyCounts.undo > 0}
        canRedo={historyCounts.redo > 0}
        tableReady={tableReady}
        onInsertTable={insertTable}
        pictureReady={pictureReady}
        onInsertPicture={(file) => void insertPicture(file)}
      />
    </div>
    </>
  );

  const pictureChrome: ReactNode = pictureSettings && pictureBox && !readOnly ? (
    <PictureChrome
      box={pictureBox}
      settings={pictureSettings}
      layoutOpen={layoutOpen}
      more={pictureMore}
      onToggle={() => setLayoutOpen((open) => !open)}
      onClose={() => setLayoutOpen(false)}
      onMore={() => setPictureMore(true)}
      onLayout={(layout) => changePicture({ layout })}
      onAnchor={(anchor) => changePicture({ anchor })}
      onWidth={previewPictureWidth}
      onCommitWidth={(width) => {
        const img = findPicture(sheetRef.current, pictureId, pictureNode.current);
        if (!img) return;
        const current = readPicture(img);
        writePicture(img, { ...current, width: Math.min(420, Math.max(40, Math.round(width))) });
        commitPicture(img);
      }}
      onPosition={(x, y) => changePicture({ x, y })}
      onResize={resizePicture}
      onRemove={removePicture}
    />
  ) : null;

  return {
    sheetRef,
    documentRef,
    pages,
    edit,
    act,
    update,
    pushHistory,
    toolbar,
    pictureChrome,
  };
}
