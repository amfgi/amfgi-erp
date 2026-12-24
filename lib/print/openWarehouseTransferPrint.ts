import { buildWarehouseTransferPrintUrl, prefersPrintWindow } from '@/lib/print/printEnvironment';

export const WAREHOUSE_TRANSFER_PRINT_DONE = 'warehouse-transfer-print-finished';
export const WAREHOUSE_TRANSFER_PRINT_ERROR = 'warehouse-transfer-print-error';

/** Open the system print dialog for a warehouse transfer without leaving the current page. */
export function openWarehouseTransferPrint(
  transferId: string,
  options?: { onError?: (message: string) => void }
): void {
  if (prefersPrintWindow()) {
    const url = buildWarehouseTransferPrintUrl(transferId);
    const opened = window.open(url, '_blank', 'noopener,noreferrer');
    if (!opened) {
      window.location.assign(url);
    }
    return;
  }

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.title = 'Warehouse transfer print';
  // The sheet measures itself to split into pages, so the frame needs a real size.
  iframe.style.cssText =
    'position:fixed;left:-10000px;top:0;width:210mm;height:297mm;border:0;visibility:hidden;pointer-events:none';

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    window.removeEventListener('message', onMessage);
    iframe.remove();
  };

  const onMessage = (event: MessageEvent) => {
    if (event.origin !== window.location.origin || event.source !== iframe.contentWindow) return;
    const data = event.data as { type?: string; message?: string } | null;
    if (!data || typeof data !== 'object') return;
    if (data.type === WAREHOUSE_TRANSFER_PRINT_DONE) {
      cleanup();
      return;
    }
    if (data.type === WAREHOUSE_TRANSFER_PRINT_ERROR) {
      options?.onError?.(data.message || 'Failed to print the transfer');
      cleanup();
    }
  };

  window.addEventListener('message', onMessage);
  window.setTimeout(cleanup, 5 * 60 * 1000);

  iframe.src = buildWarehouseTransferPrintUrl(transferId, { embed: true });
  document.body.appendChild(iframe);
}
