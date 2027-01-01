/** Reads and fills the lines of a custom section in the page, matching how its text is stored (lib/sales/sectionFields.ts). */
import { lineLabel } from '@/lib/sales/sectionFields';

type Point = { node: Node; offset: number };
/** One line on the sheet. at: where each character sits; null for the tab between two table cells. */
export type SectionLine = { text: string; at: (Point | null)[]; start: Point; end: Point };

const BLOCKS = new Set(['P', 'DIV', 'LI', 'UL', 'OL', 'TABLE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'TR', 'TD', 'TH']);

const indexOf = (node: Node) => [...(node.parentNode?.childNodes ?? [])].indexOf(node as ChildNode);

export function sectionLines(root: HTMLElement): SectionLine[] {
  const lines: SectionLine[] = [];
  let text = '';
  let at: SectionLine['at'] = [];
  let start: Point = { node: root, offset: 0 };

  function close(end: Point, next: Point, keepEmpty: boolean) {
    if (text || keepEmpty) lines.push({ text, at, start, end });
    text = '';
    at = [];
    start = next;
  }

  function walk(node: Node) {
    if (node instanceof Text) {
      [...Array(node.length).keys()].forEach((offset) => {
        const char = node.data[offset];
        if (char === '\n') {
          close({ node, offset }, { node, offset: offset + 1 }, false);
          return;
        }
        text += char === '\u200b' ? ' ' : char;
        at.push({ node, offset });
      });
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    const parent = node.parentNode ?? root;
    const index = indexOf(node);
    if (node.tagName === 'BR') {
      close({ node: parent, offset: index }, { node: parent, offset: index + 1 }, true);
      return;
    }
    if (node instanceof HTMLTableRowElement && node.cells.length === 2) {
      const [label, value] = [...node.cells].map((cell) => sectionLines(cell));
      // A cell with one line in it makes the row one line, like "label: value".
      if (label.length === 1 && value.length <= 1) {
        close({ node: parent, offset: index }, { node, offset: 0 }, false);
        const cell = node.cells[1];
        const box = cell.querySelector<HTMLElement>('.quotation-cell-box') ?? cell;
        text = `${label[0].text}\t${value[0]?.text ?? ''}`;
        at = [...label[0].at, null, ...(value[0]?.at ?? [])];
        close(value[0]?.end ?? { node: box, offset: 0 }, { node: parent, offset: index + 1 }, true);
        return;
      }
    }
    if (!BLOCKS.has(node.tagName)) {
      node.childNodes.forEach(walk);
      return;
    }
    close({ node: parent, offset: index }, { node, offset: 0 }, false);
    node.childNodes.forEach(walk);
    close({ node, offset: node.childNodes.length }, { node: parent, offset: index + 1 }, false);
  }

  root.childNodes.forEach(walk);
  close({ node: root, offset: root.childNodes.length }, { node: root, offset: root.childNodes.length }, false);
  return lines;
}

/** The labelled line the caret is on, when the caret is in its value or the value is still empty. */
export function lineAtCaret(lines: SectionLine[]): { line: SectionLine; label: string; value: string } | null {
  const selection = window.getSelection();
  if (!selection?.isCollapsed || !selection.anchorNode) return null;
  const caret = window.document.createRange();
  caret.setStart(selection.anchorNode, selection.anchorOffset);
  // comparePoint: -1 when the point is before the caret, 0 when it is the caret.
  const line = lines.filter((entry) => caret.comparePoint(entry.start.node, entry.start.offset) <= 0).at(-1) ?? lines[0];
  const read = line && lineLabel(line.text);
  if (!read) return null;
  if (read.value) {
    const first = line.at[read.valueStart];
    if (!first || caret.comparePoint(first.node, first.offset) > 0) return null;
  }
  return { line, label: read.label, value: read.value };
}

/** Puts a value on a labelled line in place of the one it has. Returns where the value ends. */
export function fillLine(line: SectionLine, value: string): Point | null {
  const read = lineLabel(line.text);
  if (!read) return null;
  const first = line.at[read.valueStart];
  const last = line.at.at(-1);
  if (first && last) {
    const range = window.document.createRange();
    range.setStart(first.node, first.offset);
    range.setEnd(last.node, last.offset + 1);
    range.deleteContents();
    const typed = value && /\S/.test(line.text[read.valueStart - 1]) ? ` ${value}` : value;
    (first.node as Text).insertData(first.offset, typed);
    return { node: first.node, offset: first.offset + typed.length };
  }
  if (last) {
    // Right after the label, with a space when the label has none.
    const typed = /\s$/.test(line.text) ? value : ` ${value}`;
    (last.node as Text).insertData(last.offset + 1, typed);
    return { node: last.node, offset: last.offset + 1 + typed.length };
  }
  const text = window.document.createTextNode(value);
  line.end.node.insertBefore(text, line.end.node.childNodes[line.end.offset] ?? null);
  return { node: text, offset: value.length };
}

/** Puts a label-free section's whole text in, a line per line. */
export function fillAll(root: HTMLElement, value: string): Point {
  const [first, ...rest] = value.split('\n').map((line) => window.document.createTextNode(line));
  root.replaceChildren(first, ...rest.map((line) => {
    const block = window.document.createElement('div');
    block.append(line);
    return block;
  }));
  const last = rest.at(-1) ?? first;
  return { node: last, offset: last.length };
}

/** A section's text as it is kept for later: the values after its labels are left out, the rest stays as typed. */
export function withoutValues(html: string): string {
  const root = window.document.createElement('div');
  root.innerHTML = html;
  for (const line of sectionLines(root)) if (lineLabel(line.text)?.value) fillLine(line, '');
  return root.innerHTML;
}
