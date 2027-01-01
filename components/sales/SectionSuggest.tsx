'use client';

import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';

import { fillAll, fillLine, lineAtCaret, sectionLines } from '@/components/sales/sectionLines';
import { lineLabel } from '@/lib/sales/sectionFields';
import { otherValues, sectionSuggestions, storedValue, type SectionSource, type SectionSuggestion } from '@/lib/sales/sectionSuggest';

type Place = { left: number; top?: number; bottom?: number };

/** The list's widest and tallest, in px (its max-w-80 and max-h-44). */
const LIST_WIDTH = 320;
const LIST_HEIGHT = 176;

/** Right under the line, or above it when the window ends too soon below. */
function placeBy(rect: DOMRect): Place {
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - LIST_WIDTH - 8));
  const above = window.innerHeight - rect.bottom < LIST_HEIGHT && rect.top > window.innerHeight - rect.bottom;
  return above ? { left, bottom: window.innerHeight - rect.top + 2 } : { left, top: rect.bottom + 2 };
}

/** How long a customer's stored values are reused before they are read again. */
const FRESH_MS = 30_000;
const loaded = new Map<string, { at: number; sources: Promise<SectionSource[]> }>();

/** What the customer's earlier documents say in one saved section, newest first. */
function loadSources(customerId: string, savedId: string) {
  const key = `${customerId}|${savedId}`;
  const held = loaded.get(key);
  if (held && Date.now() - held.at < FRESH_MS) return held.sources;
  const sources = fetch(`/api/sales/section-data?${new URLSearchParams({ customerId, savedId, limit: '300' })}`, { cache: 'no-store' })
    .then(async (response) => {
      const body = await response.json();
      if (!response.ok || !body.success) throw new Error('Request failed');
      return body.data as SectionSource[];
    });
  loaded.set(key, { at: Date.now(), sources });
  sources.catch(() => loaded.delete(key));
  return sources;
}

/**
 * Offers a saved section's earlier values while its text is typed, like the item search: only that section's
 * own data, from the same customer's documents. Wraps the section's title and text, as labels can be in either.
 */
export function SectionSuggest({ customerId, savedId, invoiceId, onPicking, children }: {
  customerId: string;
  savedId: string;
  /** The document being edited; its own values are not offered. */
  invoiceId?: string;
  /** True while a picked value goes in, so it can be its own undo step. */
  onPicking: (picking: boolean) => void;
  children: ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const asked = useRef(0);
  const [list, setList] = useState<{ items: SectionSuggestion[]; index: number; at: Place } | null>(null);
  const open = list !== null;

  const fields = () => [...(host.current?.querySelectorAll<HTMLElement>('[contenteditable="true"]') ?? [])];
  /** The title or the text, whichever is being typed in. */
  const field = () => fields().find((entry) => entry === window.document.activeElement) ?? null;

  /** What the caret is on: a labelled line, or the whole text of a section without labels. */
  function readCaret() {
    const root = field();
    if (!root) return null;
    const lines = sectionLines(root);
    if (lines.some((line) => lineLabel(line.text))) {
      const found = lineAtCaret(lines);
      if (!found) return null;
      const ends = [found.line.at.find(Boolean), found.line.at.findLast(Boolean)];
      const range = window.document.createRange();
      if (ends[0] && ends[1]) {
        range.setStart(ends[0].node, ends[0].offset);
        range.setEnd(ends[1].node, ends[1].offset + 1);
      }
      return { label: found.label, query: found.value, rect: ends[0] ? range.getBoundingClientRect() : root.getBoundingClientRect() };
    }
    // A title without labels is only a heading, not a value.
    if (root !== fields().at(-1) || root.querySelector('img, table') || !window.getSelection()?.isCollapsed) return null;
    return { label: null, query: lines.map((line) => line.text.trim()).join(' '), rect: root.getBoundingClientRect() };
  }

  async function look(typing: boolean) {
    const ask = ++asked.current;
    const first = readCaret();
    // A click opens the list only where nothing is typed yet.
    if (!first || (!typing && first.query)) {
      setList(null);
      return;
    }
    const sources = await loadSources(customerId, savedId).catch(() => []);
    const now = ask === asked.current ? readCaret() : null;
    if (!now) return;
    const items = sectionSuggestions(sources, { label: now.label, query: now.query, invoiceId });
    // With nothing typed no line is marked, so Enter still makes a new line.
    setList(items.length ? { items, index: now.query ? 0 : -1, at: placeBy(now.rect) } : null);
  }

  function shut() {
    asked.current += 1;
    setList(null);
  }

  function pick(item: SectionSuggestion) {
    const root = field();
    shut();
    if (!root) return;
    const changed = new Set([root]);
    let caret: { node: Node; offset: number } | null;
    if (item.label === null) caret = fillAll(root, item.value);
    else {
      const target = lineAtCaret(sectionLines(root));
      if (!target) return;
      // The same document's other values go on the lines that are still empty; typed ones stay.
      caret = fillLine(target.line, item.value);
      for (const entry of fields()) {
        for (const line of sectionLines(entry)) {
          const read = lineLabel(line.text);
          const value = read && !read.value ? storedValue(item.source, read.label) : '';
          if (!value) continue;
          fillLine(line, value);
          changed.add(entry);
        }
      }
    }
    if (caret) window.getSelection()?.collapse(caret.node, caret.offset);
    onPicking(true);
    // One at a time, so the second change starts from the document the first one made.
    for (const entry of changed) flushSync(() => { entry.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText' })); });
    onPicking(false);
  }

  function keys(event: ReactKeyboardEvent) {
    if (!list || event.nativeEvent.isComposing) return;
    const take = (event.key === 'Enter' || event.key === 'Tab') && list.index >= 0;
    if (!take && !['Escape', 'ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (take) pick(list.items[list.index]);
    else if (event.key === 'Escape') shut();
    else {
      const count = list.items.length;
      const index = event.key === 'ArrowDown' ? (list.index + 1) % count : (Math.max(list.index, 0) - 1 + count) % count;
      setList({ ...list, index });
    }
  }

  // The list closes on a click elsewhere and when the page moves under it.
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('[data-section-suggest]')) return;
      setList(null);
    };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  return (
    <div
      ref={host}
      onInput={(event) => {
        // A picked value is not typing.
        if (event.nativeEvent instanceof InputEvent && event.nativeEvent.inputType === 'insertReplacementText' && !event.nativeEvent.isTrusted) return;
        void look(true);
      }}
      onClick={() => void look(false)}
      onKeyDownCapture={keys}
      onBlur={shut}
    >
      {children}
      {list ? createPortal(
        <div
          data-section-suggest=""
          role="listbox"
          aria-label="Earlier values"
          className="fixed z-[80] max-h-44 w-max min-w-28 max-w-80 overflow-y-auto rounded border border-border bg-popover py-0.5 text-[11px] leading-4 text-popover-foreground shadow-md"
          style={{ left: list.at.left, top: list.at.top, bottom: list.at.bottom }}
        >
          {list.items.map((item, index) => {
            const more = otherValues(item);
            return (
              <button
                key={`${item.source.invoiceId}:${item.value}`}
                type="button"
                role="option"
                aria-selected={index === list.index}
                title={[item.label === null ? item.value : `${item.label}: ${item.value}`, more, item.source.number].filter(Boolean).join('\n')}
                className={`block w-full truncate px-2 py-0.5 text-left ${index === list.index ? 'bg-muted' : 'hover:bg-muted/60'}`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={(event) => {
                  event.stopPropagation();
                  pick(item);
                }}
              >
                {item.label === null ? null : <span className="text-muted-foreground">{item.label}: </span>}
                <span className="font-medium">{item.value.replace(/\n/g, ', ')}</span>
                {more ? <span className="ml-2 text-muted-foreground">{more}</span> : null}
              </button>
            );
          })}
        </div>,
        window.document.body,
      ) : null}
    </div>
  );
}
