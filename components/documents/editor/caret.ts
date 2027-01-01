/** Caret and line-break handling for contentEditable document fields. */

export function normalizedHtml(value: string) {
  const trimmed = value.trim();
  if (trimmed === '' || trimmed === '<br>' || trimmed === '<div><br></div>') return '';
  // Chrome serializes <img /> as <img>. That difference is not an edit.
  return trimmed.replace(/<img\b([^>]*?)\s*\/>/gi, '<img$1>');
}

export function caretOffset(root: HTMLElement) {
  const selection = window.getSelection();
  if (!selection?.rangeCount || !selection.anchorNode || !root.contains(selection.anchorNode)) return null;
  try {
    const range = selection.getRangeAt(0).cloneRange();
    range.selectNodeContents(root);
    range.setEnd(selection.anchorNode, selection.anchorOffset);
    return range.toString().length;
  } catch {
    return null;
  }
}

export function selectionInside(root: HTMLElement) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return false;
  const range = selection.getRangeAt(0);
  return !!range.startContainer && root.contains(range.startContainer) && !!range.endContainer && root.contains(range.endContainer);
}

/** True only when Backspace or Delete would leave this field. A line break still belongs to this field. */
export function caretAtEdge(root: HTMLElement, edge: 'start' | 'end') {
  const selection = window.getSelection();
  if (!selection?.rangeCount || !selection.isCollapsed) return false;
  const range = selection.getRangeAt(0);
  if (!range.startContainer || !root.contains(range.startContainer)) return false;
  try {
    const probe = range.cloneRange();
    probe.selectNodeContents(root);
    if (edge === 'start') probe.setEnd(range.startContainer, range.startOffset);
    else probe.setStart(range.endContainer, range.endOffset);
    if (probe.toString().replace(/\u200b/g, '').length > 0) return false;
    return probe.cloneContents().querySelector('img, table, svg, br') == null;
  } catch {
    return false;
  }
}

export function emitFieldInput(root: HTMLElement, direction: 'backward' | 'forward') {
  root.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: direction === 'backward' ? 'deleteContentBackward' : 'deleteContentForward' }));
}

export function placeRange(range: Range) {
  const selection = window.getSelection();
  if (!selection) return;
  selection.removeAllRanges();
  selection.addRange(range);
}

export function collapseIn(node: Node, offset: number) {
  const range = window.document.createRange();
  range.setStart(node, Math.max(0, Math.min(offset, node instanceof Text ? node.length : node.childNodes.length)));
  range.collapse(true);
  placeRange(range);
}

export function lineAtCaretStart(root: HTMLElement, range: Range) {
  const container = range.startContainer;
  const element = container instanceof Element ? container : container.parentElement;
  if (!element || element === root) return null;
  const line = element.closest('div, p, li, h1, h2, h3, blockquote');
  if (!(line instanceof HTMLElement) || line === root || !root.contains(line)) return null;
  try {
    const probe = range.cloneRange();
    probe.selectNodeContents(line);
    probe.setEnd(range.startContainer, range.startOffset);
    if (probe.toString().replace(/\u200b/g, '').length > 0) return null;
    if (probe.cloneContents().querySelector('img, table')) return null;
  } catch {
    return null;
  }
  return line;
}

export function isBreakChar(value: string | undefined) {
  return value === '\n' || value === '\r';
}

/** The line-break character immediately before the caret, if Backspace should remove a line. */
export function breakBeforeCaret(range: Range) {
  const container = range.startContainer;
  if (container instanceof Text && range.startOffset > 0 && isBreakChar(container.data[range.startOffset - 1])) return container;
  let previous: Node | null = null;
  if (container instanceof Text && range.startOffset === 0) previous = container.previousSibling;
  else if (container instanceof Element) previous = container.childNodes[range.startOffset - 1] ?? null;
  if (!previous) {
    const element = container instanceof Element ? container : container.parentElement;
    if (element && range.startOffset === 0) previous = element.previousSibling;
  }
  if (previous instanceof HTMLBRElement) return previous;
  if (previous instanceof Text && isBreakChar(previous.data.at(-1))) return previous;
  return null;
}

/** Breaks after the caret with nothing else after them. Enter leaves two of these so the empty line shows. */
export function trailingBreaks(range: Range) {
  const nodes: Array<Text | HTMLBRElement> = [];
  let container: Node = range.startContainer;
  let offset = range.startOffset;
  if (container instanceof Text && offset < container.length) {
    if (![...container.data.slice(offset)].every(isBreakChar)) return [];
    nodes.push(container);
    container = container.parentNode ?? container;
    offset = [...(container.childNodes ?? [])].indexOf(range.startContainer) + 1;
  }
  if (!(container instanceof Element) && container.parentNode) {
    offset = [...container.parentNode.childNodes].indexOf(container) + 1;
    container = container.parentNode;
  }
  if (!(container instanceof Element)) return nodes;
  for (let index = offset; index < container.childNodes.length; index += 1) {
    const child = container.childNodes[index];
    if (child instanceof HTMLBRElement || (child instanceof Text && [...child.data].every(isBreakChar) && child.data.length > 0)) {
      nodes.push(child);
      continue;
    }
    return [];
  }
  return nodes;
}

export function removeLineBreak(root: HTMLElement, line: HTMLElement) {
  const previous = line.previousSibling;
  const empty = !line.textContent?.replace(/\u00a0/g, '').trim() && line.querySelector('img, table') == null;
  if (!previous) {
    if (!empty) return false;
    line.remove();
    collapseIn(root, 0);
    return true;
  }
  if (empty) {
    line.remove();
    if (previous instanceof Text) collapseIn(previous, previous.length);
    else if (previous instanceof HTMLElement) collapseIn(previous, previous.childNodes.length);
    return true;
  }
  if (previous instanceof HTMLElement) {
    const join = previous.childNodes.length;
    while (line.firstChild) previous.appendChild(line.firstChild);
    line.remove();
    collapseIn(previous, join);
    return true;
  }
  if (previous instanceof Text) {
    const join = previous.length;
    previous.data += line.textContent || '';
    line.remove();
    collapseIn(previous, join);
    return true;
  }
  return false;
}

export function trailingBreakChars(nodes: Array<Text | HTMLBRElement>) {
  return nodes.reduce((total, node) => total + (node instanceof HTMLBRElement ? 1 : node.data.length), 0);
}

export function removeBreakNodes(nodes: Array<Text | HTMLBRElement>, range: Range) {
  for (const node of nodes) {
    if (!(node instanceof Text)) {
      node.remove();
      continue;
    }
    if (node === range.startContainer && range.startOffset > 0 && range.startOffset < node.length) node.deleteData(range.startOffset, node.length - range.startOffset);
    else node.remove();
  }
}

export function placeCaretAfterBreak(root: HTMLElement) {
  const selection = window.getSelection();
  if (selection?.rangeCount && selection.anchorNode && root.contains(selection.anchorNode)) return;
  const range = window.document.createRange();
  range.selectNodeContents(root);
  range.collapse(false);
  placeRange(range);
}

/** One leftover newline does not show a line, but the next Backspace would skip it and delete a letter. */
export function removePlaceholderBreak(root: HTMLElement) {
  const selection = window.getSelection();
  if (!selection?.rangeCount || !selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer)) return;
  const leftover = trailingBreaks(range);
  if (trailingBreakChars(leftover) !== 1) return;
  removeBreakNodes(leftover, range);
  placeCaretAfterBreak(root);
}

/** Removes the Enter line first, then one character. selection.modify skips line breaks and eats the letter instead. */
export function removeBackward(root: HTMLElement, word: boolean) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  if (!range.collapsed) {
    range.deleteContents();
    emitFieldInput(root, 'backward');
    return;
  }
  const line = lineAtCaretStart(root, range);
  if (line && line.parentElement === root && removeLineBreak(root, line)) {
    emitFieldInput(root, 'backward');
    return;
  }
  const trailing = trailingBreaks(range);
  const breakNode = breakBeforeCaret(range);
  if (!breakNode && trailing.length > 0 && trailingBreakChars(trailing) >= 2) {
    removeBreakNodes(trailing, range);
    placeCaretAfterBreak(root);
    emitFieldInput(root, 'backward');
    return;
  }
  if (breakNode instanceof HTMLBRElement) {
    const parent = breakNode.parentNode;
    if (!parent) return;
    const index = [...parent.childNodes].indexOf(breakNode);
    breakNode.remove();
    collapseIn(parent, Math.max(0, index));
    removePlaceholderBreak(root);
    emitFieldInput(root, 'backward');
    return;
  }
  if (breakNode instanceof Text) {
    const offset = range.startContainer === breakNode ? range.startOffset : breakNode.length;
    if (offset > 0 && isBreakChar(breakNode.data[offset - 1])) {
      breakNode.deleteData(offset - 1, 1);
      if (breakNode.data.length === 0) {
        const parent = breakNode.parentNode;
        const index = parent ? [...parent.childNodes].indexOf(breakNode) : 0;
        breakNode.remove();
        if (parent) collapseIn(parent, Math.max(0, index));
      } else collapseIn(breakNode, offset - 1);
      removePlaceholderBreak(root);
      emitFieldInput(root, 'backward');
    }
    return;
  }
  if (word && typeof selection.modify === 'function') {
    try {
      selection.modify('extend', 'backward', 'word');
    } catch {
      return;
    }
    if (!selection.isCollapsed && selection.anchorNode && selection.focusNode && root.contains(selection.anchorNode) && root.contains(selection.focusNode)) {
      selection.getRangeAt(0).deleteContents();
      emitFieldInput(root, 'backward');
    }
    return;
  }
  // A space at the end of a line does not show, so the browser would step over it and take the letter before it too.
  const typed = range.startContainer;
  if (typed instanceof Text && typed.data[range.startOffset - 1] === ' ') {
    typed.deleteData(range.startOffset - 1, 1);
    emitFieldInput(root, 'backward');
    return;
  }
  try {
    selection.modify('extend', 'backward', 'character');
  } catch {
    return;
  }
  if (!selection.isCollapsed && selection.anchorNode && selection.focusNode && root.contains(selection.anchorNode) && root.contains(selection.focusNode)) {
    selection.getRangeAt(0).deleteContents();
    emitFieldInput(root, 'backward');
  }
}

export function placeCaret(root: HTMLElement, offset: number) {
  const selection = window.getSelection();
  if (!selection) return;
  const walker = window.document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let remaining = offset;
  let node = walker.nextNode();
  while (node) {
    const length = node.textContent?.length ?? 0;
    if (remaining <= length) {
      const range = window.document.createRange();
      range.setStart(node, remaining);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
      return;
    }
    remaining -= length;
    node = walker.nextNode();
  }
  const range = window.document.createRange();
  range.selectNodeContents(root);
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
}
