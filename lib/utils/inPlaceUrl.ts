/**
 * Changes the query string of the current page without a server round trip, and tells the
 * app shell not to restore a saved scroll position for the new URL. Use it for in-page
 * tabs and filters, where the page should stay where it is.
 */
let keepScrollFor: string | null = null;

export function replaceUrlInPlace(href: string) {
  if (typeof window === 'undefined') return;
  if (`${window.location.pathname}${window.location.search}` === href) return;
  keepScrollFor = href;
  window.history.replaceState(null, '', href);
}

/** True once for a URL that replaceUrlInPlace just set; the app shell then keeps the scroll. */
export function consumeKeepScroll(href: string): boolean {
  if (keepScrollFor !== href) return false;
  keepScrollFor = null;
  return true;
}
