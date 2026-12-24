export const CUSTOMERS_DIRECTORY_URL_KEY = 'customers-directory-url';

export function readCustomersDirectoryUrl(): string {
  if (typeof window === 'undefined') return '/customers';
  try {
    const stored = window.sessionStorage.getItem(CUSTOMERS_DIRECTORY_URL_KEY);
    if (stored === '/customers' || stored?.startsWith('/customers?')) return stored;
  } catch {
    /* ignore */
  }
  return '/customers';
}

export function rememberCustomersDirectoryUrl(url: string) {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(CUSTOMERS_DIRECTORY_URL_KEY, url);
  } catch {
    /* ignore */
  }
}
