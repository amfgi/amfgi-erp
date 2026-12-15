export const SUPPLIERS_DIRECTORY_URL_KEY = 'suppliers-directory-url';

export function readSuppliersDirectoryUrl(): string {
  if (typeof window === 'undefined') return '/suppliers';
  try {
    const stored = window.sessionStorage.getItem(SUPPLIERS_DIRECTORY_URL_KEY);
    if (stored === '/suppliers' || stored?.startsWith('/suppliers?')) return stored;
  } catch {
    /* ignore */
  }
  return '/suppliers';
}

export function rememberSuppliersDirectoryUrl(url: string) {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(SUPPLIERS_DIRECTORY_URL_KEY, url);
  } catch {
    /* ignore */
  }
}
