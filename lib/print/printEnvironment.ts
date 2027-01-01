export type DeliveryNotePrintParams = {
  transactionId?: string;
  deliveryNoteId?: string;
  templateId?: string;
};

export type DispatchNotePrintParams = {
  transactionIds: string[];
  templateId?: string;
};

/** Touch-first devices where hidden iframe printing is unreliable (iOS/Android). */
export function prefersPrintWindow(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.matchMedia('(pointer: coarse)').matches) return true;
  return /Android|iPhone|iPad|iPod|Mobile|webOS|BlackBerry|IEMobile|Opera Mini/i.test(
    navigator.userAgent
  );
}

/** The letterhead comes from Google Drive, so printing waits for it. Gives up after `timeoutMs`. */
export async function waitForPrintImages(timeoutMs = 15000): Promise<void> {
  const images = Array.from(document.querySelectorAll<HTMLImageElement>('.document-renderer-root img'));
  const loaded = images
    .filter((img) => !img.complete)
    .map(
      (img) =>
        new Promise<void>((resolve) => {
          img.addEventListener('load', () => resolve(), { once: true });
          img.addEventListener('error', () => resolve(), { once: true });
        })
    );
  if (loaded.length === 0) return;
  await Promise.race([Promise.all(loaded), new Promise((resolve) => setTimeout(resolve, timeoutMs))]);
}

export function buildDeliveryNotePrintUrl(
  params: DeliveryNotePrintParams,
  options?: { embed?: boolean }
): string {
  const sp = new URLSearchParams();
  if (params.transactionId) sp.set('id', params.transactionId);
  if (params.deliveryNoteId) sp.set('deliveryNoteId', params.deliveryNoteId);
  if (params.templateId) sp.set('templateId', params.templateId);
  if (options?.embed) sp.set('embed', '1');
  return `/print/delivery-note?${sp.toString()}`;
}

export function buildDispatchNotePrintUrl(
  params: DispatchNotePrintParams,
  options?: { embed?: boolean }
): string {
  const sp = new URLSearchParams();
  if (params.transactionIds.length > 0) {
    sp.set('ids', params.transactionIds.join(','));
  }
  if (params.templateId) sp.set('templateId', params.templateId);
  if (options?.embed) sp.set('embed', '1');
  return `/print/dispatch-note?${sp.toString()}`;
}
