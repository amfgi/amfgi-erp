/** A4 page packing shared by document sheets (quotation, proforma, invoice). */

export const PAGE_INNER_MM = 229;

export type PageSlice = { id: string; top: number; height: number };

export function fallbackPages(ids: string[]): PageSlice[][] {
  return [ids.map((id) => ({ id, top: 0, height: 0 }))];
}

export function pagesMatchBlocks(plan: PageSlice[][] | null, ids: string[]) {
  if (!plan?.length) return false;
  const seen: string[] = [];
  for (const page of plan) {
    for (const slice of page) {
      if (!seen.includes(slice.id)) seen.push(slice.id);
    }
  }
  return seen.join('|') === ids.join('|');
}

export function samePagePlan(current: PageSlice[][] | null, packed: PageSlice[][]) {
  if (!current || current.length !== packed.length) return false;
  for (let page = 0; page < current.length; page += 1) {
    if (current[page].length !== packed[page].length) return false;
    for (let index = 0; index < current[page].length; index += 1) {
      const left = current[page][index];
      const right = packed[page][index];
      if (left.id !== right.id || left.top !== right.top) return false;
      if (Math.abs(left.height - right.height) > 2) return false;
    }
  }
  return true;
}

/** Splits the [data-break] blocks inside a sheet into A4 pages. Measures the DOM; does not change it. */
export function packPages(current: HTMLElement, blockIds: string[]): PageSlice[][] {
  const frame = current.querySelector<HTMLElement>('[data-quotation-frame]');
  const limit = frame && frame.clientHeight > 40 ? frame.clientHeight - 1 : (PAGE_INNER_MM / 25.4) * 96;
  const nodes = [...current.querySelectorAll<HTMLElement>('[data-break]')];
  const packed: PageSlice[][] = [[]];
  let used = 0;
  for (const node of nodes) {
    const id = node.dataset.break || '';
    if (!id) continue;
    const full = node.querySelector<HTMLElement>('.quotation-block-full');
    const style = window.getComputedStyle(node);
    const margin = parseFloat(style.marginTop || '0') + parseFloat(style.marginBottom || '0');
    const content = Math.max(full ? full.offsetHeight : node.offsetHeight, 1);
    if (id === 'header') {
      packed[packed.length - 1].push({ id, top: 0, height: 0 });
      used += margin + content;
      continue;
    }
    let page = packed[packed.length - 1];
    const needed = margin + content;
    if (page.length > 0 && needed > limit - used + 2 && needed <= limit + 2) {
      packed.push([]);
      used = 0;
      page = packed[packed.length - 1];
    }
    if (needed <= limit - used + 2 || (page.length === 0 && needed <= limit + 2)) {
      page.push({ id, top: 0, height: 0 });
      used += needed;
      continue;
    }
    let top = 0;
    let left = content;
    let lead = margin;
    let guard = 0;
    while (left > 0.5 && guard < 24) {
      guard += 1;
      page = packed[packed.length - 1];
      const room = limit - used;
      if (page.length > 0 && room < lead + 24) {
        packed.push([]);
        used = 0;
        continue;
      }
      let take = Math.min(left, Math.max(0, room - lead));
      if (page.length === 0 && take < 8) take = Math.min(left, Math.max(8, limit - lead));
      if (take < 1) break;
      if (left - take < 4) take = left;
      const natural = top < 0.5 && left - take < 0.5;
      page.push({ id, top: Math.round(top), height: natural ? 0 : Math.round(take) });
      used += lead + take;
      top += take;
      left -= take;
      lead = 0;
      if (left > 0.5) {
        packed.push([]);
        used = 0;
      }
    }
  }
  const nextPages = packed.filter((page) => page.length > 0);
  const overflowing = new Set<string>();
  for (const frameNode of current.querySelectorAll<HTMLElement>('[data-quotation-frame]')) {
    const bottom = frameNode.getBoundingClientRect().bottom;
    for (const node of frameNode.querySelectorAll<HTMLElement>('[data-break]')) {
      const id = node.dataset.break || '';
      if (!id || id === 'header') continue;
      const full = node.querySelector<HTMLElement>('.quotation-block-full') || node;
      if (full.getBoundingClientRect().bottom > bottom + 2) overflowing.add(id);
    }
  }
  const fitted: PageSlice[][] = [];
  for (const page of (nextPages.length ? nextPages : fallbackPages(blockIds))) {
    let bucket: PageSlice[] = [];
    for (const slice of page) {
      if (slice.top === 0 && overflowing.has(slice.id) && bucket.length > 0) {
        fitted.push(bucket);
        bucket = [];
      }
      bucket.push(slice);
    }
    if (bucket.length) fitted.push(bucket);
  }
  const flowPages = fitted.filter((page) => page.length > 0);
  return flowPages;
}
