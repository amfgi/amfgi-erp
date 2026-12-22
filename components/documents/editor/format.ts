import type { MouseEvent as ReactMouseEvent } from 'react';

/** Word-style formatting for contentEditable document fields. */

export const FONTS = ['Calibri', 'Cambria', 'Arial', 'Times New Roman', 'Georgia', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Courier New', 'Segoe UI', 'Garamond'] as const;
export const SIZES = ['8', '9', '10', '11', '12', '14', '16', '18', '20', '24', '28', '36'] as const;

export const HIGHLIGHTS = [
  { name: 'Yellow', value: '#ffff00' },
  { name: 'Bright Green', value: '#00ff00' },
  { name: 'Turquoise', value: '#00ffff' },
  { name: 'Pink', value: '#ff00ff' },
  { name: 'Blue', value: '#0000ff' },
  { name: 'Red', value: '#ff0000' },
  { name: 'Dark Blue', value: '#000080' },
  { name: 'Teal', value: '#008080' },
  { name: 'Green', value: '#008000' },
  { name: 'Violet', value: '#800080' },
  { name: 'Dark Red', value: '#800000' },
  { name: 'Dark Yellow', value: '#808000' },
  { name: 'Gray 50%', value: '#808080' },
  { name: 'Gray 25%', value: '#c0c0c0' },
  { name: 'Black', value: '#000000' },
] as const;

export const TEXT_COLORS = [
  '#000000', '#7f7f7f', '#880015', '#ed1c24', '#ff7f27', '#fff200',
  '#22b14c', '#00a2e8', '#3f48cc', '#a349a4',
  '#ffffff', '#c3c3c3', '#b97a57', '#ffaec9', '#ffc90e', '#efe4b0',
  '#b5e61d', '#99d9ea', '#7092be', '#c8bfe7',
] as const;

export type HeadingLevel = 'normal' | 'h1' | 'h2' | 'h3';

export const HEADING_STYLES: Record<HeadingLevel, { tag: 'p' | 'h1' | 'h2' | 'h3'; label: string; pt: string; weight: string; color: string; margin: string }> = {
  normal: { tag: 'p', label: 'Normal', pt: '11', weight: '400', color: '', margin: '0' },
  h1: { tag: 'h1', label: 'Heading 1', pt: '16', weight: '700', color: '#111111', margin: '10pt 0 4pt' },
  h2: { tag: 'h2', label: 'Heading 2', pt: '14', weight: '700', color: '#111111', margin: '8pt 0 2pt' },
  h3: { tag: 'h3', label: 'Heading 3', pt: '12', weight: '700', color: '#111111', margin: '6pt 0 2pt' },
};

export type FormatMarks = {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  superscript: boolean;
  subscript: boolean;
  align: 'left' | 'center' | 'right' | 'justify';
  fontFamily: string;
  fontSize: string;
  heading: HeadingLevel;
  lineHeight: string;
};

export const DEFAULT_MARKS: FormatMarks = {
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  superscript: false,
  subscript: false,
  align: 'left',
  fontFamily: 'Calibri',
  fontSize: '11',
  heading: 'normal',
  lineHeight: '1.15',
};

export const LINE_SPACINGS = [
  { value: '1', label: '1.0', hint: 'Single' },
  { value: '1.15', label: '1.15', hint: '' },
  { value: '1.5', label: '1.5', hint: '1.5 lines' },
  { value: '2', label: '2.0', hint: 'Double' },
  { value: '2.5', label: '2.5', hint: '' },
  { value: '3', label: '3.0', hint: 'Triple' },
] as const;

export function preventToolbarMouseDown(event: ReactMouseEvent) {
  event.preventDefault();
}

export function matchFont(family: string) {
  const cleaned = family.replace(/["']/g, '').toLowerCase();
  return FONTS.find((font) => cleaned.includes(font.toLowerCase())) ?? 'Calibri';
}

export function matchSize(px: number) {
  const pt = Math.round((px * 72) / 96);
  return SIZES.reduce((nearest, size) => (Math.abs(Number(size) - pt) < Math.abs(Number(nearest) - pt) ? size : nearest), SIZES[3]);
}

export function sameMarks(left: FormatMarks, right: FormatMarks) {
  return left.bold === right.bold
    && left.italic === right.italic
    && left.underline === right.underline
    && left.strike === right.strike
    && left.superscript === right.superscript
    && left.subscript === right.subscript
    && left.align === right.align
    && left.fontFamily === right.fontFamily
    && left.fontSize === right.fontSize
    && left.heading === right.heading
    && left.lineHeight === right.lineHeight;
}

export function spacingNumber(value: string) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.round(number * 100) / 100;
}

export function normalizeLineHeight(value: string | undefined) {
  const number = spacingNumber(value ?? '');
  if (number == null) return null;
  const clamped = Math.min(5, Math.max(0.5, number));
  return String(clamped);
}

export function matchLineHeight(style: CSSStyleDeclaration) {
  const font = parseFloat(style.fontSize);
  const line = parseFloat(style.lineHeight);
  if (!font || !Number.isFinite(line)) return '1.15';
  const ratio = line / font;
  const nearest = LINE_SPACINGS.reduce((best, item) => (
    Math.abs(Number(item.value) - ratio) < Math.abs(Number(best.value) - ratio) ? item : best
  ));
  if (Math.abs(Number(nearest.value) - ratio) <= 0.08) return nearest.value;
  return String(Math.round(ratio * 100) / 100);
}

export function spacingElement(element: Element | null) {
  if (!element) return null;
  let target = element;
  if (target instanceof HTMLElement && target.isContentEditable) {
    const node = window.getSelection()?.anchorNode;
    const inner = node && node !== target && target.contains(node)
      ? (node instanceof Element ? node : node.parentElement)
      : target.querySelector('p, h1, h2, h3, li, div, blockquote, td, th');
    if (inner instanceof Element && inner !== target) target = inner;
  }
  const block = target.closest('li, p, h1, h2, h3, blockquote, td, th, div');
  return block instanceof HTMLElement ? block : null;
}

export function readHeading(element: Element | null): HeadingLevel {
  const tag = element?.closest('h1, h2, h3')?.tagName.toLowerCase();
  if (tag === 'h1' || tag === 'h2' || tag === 'h3') return tag;
  return 'normal';
}

export function readMarks(element: Element | null): FormatMarks {
  if (!element) return DEFAULT_MARKS;
  const style = window.getComputedStyle(element);
  const weight = style.fontWeight;
  const align = style.textAlign === 'center' ? 'center' : style.textAlign === 'right' || style.textAlign === 'end' ? 'right' : style.textAlign === 'justify' ? 'justify' : 'left';
  const decorated = (line: string) => {
    for (let node: Element | null = element; node && !node.matches('[contenteditable="true"]'); node = node.parentElement) {
      if (window.getComputedStyle(node).textDecorationLine.includes(line)) return true;
    }
    return window.getComputedStyle(element).textDecorationLine.includes(line);
  };
  return {
    bold: weight === 'bold' || Number(weight) >= 600,
    italic: style.fontStyle === 'italic',
    underline: style.textDecorationLine.includes('underline'),
    strike: decorated('line-through'),
    superscript: Boolean(element.closest('sup')),
    subscript: Boolean(element.closest('sub')),
    align,
    fontFamily: matchFont(style.fontFamily),
    fontSize: matchSize(parseFloat(style.fontSize) || 14.67),
    heading: readHeading(element),
    lineHeight: matchLineHeight(window.getComputedStyle(spacingElement(element) ?? element)),
  };
}

export function isHeadingLevel(value: string | undefined): value is HeadingLevel {
  return value === 'normal' || value === 'h1' || value === 'h2' || value === 'h3';
}

export function headingPointSize(node: HTMLElement) {
  const heading = node.closest('h1, h2, h3');
  if (!(heading instanceof HTMLElement)) return null;
  const inline = /^(\d+(?:\.\d+)?)pt$/i.exec(heading.style.fontSize);
  if (inline) return inline[1];
  if (heading.tagName === 'H1') return HEADING_STYLES.h1.pt;
  if (heading.tagName === 'H2') return HEADING_STYLES.h2.pt;
  if (heading.tagName === 'H3') return HEADING_STYLES.h3.pt;
  return null;
}

export function isMaxFontNode(node: HTMLElement) {
  const size = node.style.fontSize.toLowerCase();
  return size.includes('xxx-large') || (node.tagName === 'FONT' && node.getAttribute('size') === '7');
}

export function paintFontSize(field: HTMLElement, range: Range | null, pt: string, keepHeading = false) {
  for (const node of field.querySelectorAll<HTMLElement>('span, font, div, p')) {
    if (!isMaxFontNode(node)) continue;
    if (range) {
      try {
        if (!range.intersectsNode(node)) continue;
      } catch {
        continue;
      }
    }
    node.style.fontSize = `${(keepHeading ? headingPointSize(node) : null) ?? pt}pt`;
    node.removeAttribute('size');
  }
}

export function paintHeadingBlock(block: HTMLElement, level: HeadingLevel) {
  const spec = HEADING_STYLES[level];
  block.style.fontSize = `${spec.pt}pt`;
  block.style.fontWeight = spec.weight;
  block.style.lineHeight = '1.15';
  block.style.margin = spec.margin;
  block.style.color = spec.color;
  for (const child of block.querySelectorAll<HTMLElement>('span, font, b, strong')) {
    child.style.fontSize = '';
    child.style.fontWeight = '';
    if (child.tagName === 'FONT') child.removeAttribute('size');
  }
}

export function blocksInSelection(field: HTMLElement, tag: string) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return [];
  const range = selection.getRangeAt(0);
  const matches: HTMLElement[] = [];
  for (const node of field.querySelectorAll<HTMLElement>(tag)) {
    if (node === field || !field.contains(node)) continue;
    try {
      if (!range.intersectsNode(node)) continue;
    } catch {
      continue;
    }
    matches.push(node);
  }
  return matches.filter((node) => !matches.some((other) => other !== node && node.contains(other)));
}

export function applyHeading(field: HTMLElement, level: HeadingLevel) {
  const spec = HEADING_STYLES[level];
  const text = field.textContent?.replace(/\u00a0/g, ' ').trim() ?? '';
  if (!text && field.querySelectorAll('table, img').length === 0) {
    field.innerHTML = `<${spec.tag}><br></${spec.tag}>`;
    const block = field.querySelector<HTMLElement>(`:scope > ${spec.tag}`);
    if (!block) return;
    paintHeadingBlock(block, level);
    const range = window.document.createRange();
    range.setStart(block, 0);
    range.collapse(true);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    return;
  }
  window.document.execCommand('formatBlock', false, spec.tag);
  let blocks = blocksInSelection(field, spec.tag);
  if (blocks.length === 0) {
    window.document.execCommand('formatBlock', false, `<${spec.tag}>`);
    blocks = blocksInSelection(field, spec.tag);
  }
  for (const block of blocks) paintHeadingBlock(block, level);
}

export function lineHeightLeaves(field: HTMLElement, range: Range | null) {
  const blocks = [...field.querySelectorAll<HTMLElement>('p, h1, h2, h3, li, div, blockquote, td, th')];
  const hits = range
    ? blocks.filter((node) => {
      try {
        return range.intersectsNode(node);
      } catch {
        return false;
      }
    })
    : [];
  return hits.filter((node) => !hits.some((other) => other !== node && node.contains(other)));
}

export function wrapLooseLineHeight(field: HTMLElement, spacing: string) {
  const kept = new Set(['P', 'H1', 'H2', 'H3', 'LI', 'DIV', 'BLOCKQUOTE', 'TABLE', 'UL', 'OL']);
  const loose = [...field.childNodes].filter((node) => !(node instanceof HTMLElement && kept.has(node.tagName)));
  if (!loose.length) return;
  const wrapper = window.document.createElement('div');
  wrapper.style.lineHeight = spacing;
  field.insertBefore(wrapper, loose[0]);
  for (const node of loose) wrapper.appendChild(node);
  if (!wrapper.childNodes.length) wrapper.appendChild(window.document.createElement('br'));
}

export function applyLineHeight(field: HTMLElement, spacing: string) {
  const selection = window.getSelection();
  const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
  const leaves = lineHeightLeaves(field, range);
  for (const node of leaves) node.style.lineHeight = spacing;
  const anchor = selection?.anchorNode;
  if (anchor && leaves.some((node) => node.contains(anchor))) return;
  wrapLooseLineHeight(field, spacing);
}

/**
 * Runs one toolbar command on the focused rich-text field.
 * The caller restores the selection first and fires the input event after.
 */
export function runFormatCommand(field: HTMLElement | null, command: string, value: string | undefined, fallbackRange: Range | null) {
  window.document.execCommand('styleWithCSS', false, 'true');
  let applied = true;
  if (command === 'heading') {
    if (field && isHeadingLevel(value)) applyHeading(field, value);
  } else if (command === 'lineHeight') {
    const spacing = normalizeLineHeight(value);
    if (field && spacing) applyLineHeight(field, spacing);
  } else if (command === 'fontSize' || command === 'fontStep') {
    let pt = SIZES.includes(value as (typeof SIZES)[number]) ? value! : '11';
    if (command === 'fontStep') {
      // Word's grow and shrink font shortcuts: one step up or down the size list from the size at the caret.
      const anchor = window.getSelection()?.anchorNode ?? fallbackRange?.startContainer ?? null;
      const element = anchor instanceof Element ? anchor : anchor?.parentElement ?? null;
      const current = matchSize(parseFloat(element ? window.getComputedStyle(element).fontSize : '') || 14.67);
      const index = SIZES.indexOf(current) + (value === 'down' ? -1 : 1);
      pt = SIZES[Math.max(0, Math.min(SIZES.length - 1, index))];
    }
    window.document.execCommand('fontSize', false, '7');
    const range = window.getSelection()?.rangeCount ? window.getSelection()!.getRangeAt(0) : fallbackRange;
    if (field) paintFontSize(field, range, pt);
  } else if (command === 'removeFormat') {
    applied = window.document.execCommand('removeFormat');
    const range = window.getSelection()?.rangeCount ? window.getSelection()!.getRangeAt(0) : fallbackRange;
    if (field && range) clearInlineFormatting(field, range);
  } else {
    applied = window.document.execCommand(command, false, value);
  }
  return applied;
}

const INLINE_FORMAT_TAGS = 'span, font, b, strong, i, em, u, s, strike, sub, sup';

/**
 * Word's Clear formatting (Ctrl+Space) takes off every character style in the selection. The browser's own
 * command leaves some behind (superscript, a size or colour on a span), so the wrappers left are unwrapped too.
 * Paragraph settings such as alignment stay, as in Word.
 */
function clearInlineFormatting(field: HTMLElement, range: Range) {
  // A wrapper counts when all of its text lies in the selection.
  const inside = (node: Node) => {
    const walker = window.document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const texts: Text[] = [];
    for (let text = walker.nextNode(); text; text = walker.nextNode()) texts.push(text as Text);
    if (!texts.length) return range.intersectsNode(node);
    const first = texts[0];
    const last = texts[texts.length - 1];
    return range.comparePoint(first, 0) === 0 && range.comparePoint(last, last.length) === 0;
  };
  const wrappers = [...field.querySelectorAll<HTMLElement>(INLINE_FORMAT_TAGS)].filter((node) => !node.querySelector('img, table') && inside(node));
  for (const node of wrappers.reverse()) {
    const parent = node.parentNode;
    if (!parent) continue;
    while (node.firstChild) parent.insertBefore(node.firstChild, node);
    parent.removeChild(node);
  }
  field.normalize();
}
