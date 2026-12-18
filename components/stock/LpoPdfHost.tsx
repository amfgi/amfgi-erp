'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

import { LpoSheet } from '@/components/stock/LpoSheet';
import { useVatRate } from '@/lib/accounting/useVatRate';
import { lpoFileName, lpoSheetOf } from '@/lib/stock/lpoDocument';
import type { LocalPurchaseOrderDetail } from '@/store/hooks';

export const LPO_PAGE_SELECTOR = '.quotation-page';

/** The sheet as saved, or one built from the lines for an LPO made before the sheet editor. */
export function lpoPrintSheet(order: LocalPurchaseOrderDetail) {
  return lpoSheetOf({ ...order, supplier: order.supplier ?? null });
}

export function lpoPdfName(order: LocalPurchaseOrderDetail) {
  return lpoFileName(lpoPrintSheet(order), order.lpoNumber);
}

/** Resolves once the hidden sheet has its pages laid out, so the PDF matches the editor. */
export function waitForLpoPrintRoot(id: string) {
  return new Promise<HTMLElement>((resolve, reject) => {
    const started = performance.now();
    const check = () => {
      const root = document.getElementById(id);
      const page = root?.querySelector<HTMLElement>(LPO_PAGE_SELECTOR);
      if (root && page && page.offsetHeight > 0) {
        // Page packing settles over a few frames after the first paint.
        window.setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve(root))), 400);
        return;
      }
      if (performance.now() - started > 3000) {
        reject(new Error('The page is not ready'));
        return;
      }
      window.requestAnimationFrame(check);
    };
    check();
  });
}

export default function LpoPdfHost({
  order,
  rootId,
}: {
  order: LocalPurchaseOrderDetail | null;
  rootId: string;
}) {
  const [mounted, setMounted] = useState(false);
  const { hundredths } = useVatRate();
  useEffect(() => setMounted(true), []);
  // The VAT line needs the rate; the PDF waits for it.
  if (!order || !mounted || hundredths == null) return null;
  return createPortal(
    <div id={rootId} className="pointer-events-none fixed left-0 top-0 -z-10 h-0 w-[210mm] overflow-hidden" aria-hidden>
      <LpoSheet
        document={lpoPrintSheet(order)}
        readOnly
        lpoNumber={order.lpoNumber}
        letterheadUrl={order.company.letterheadUrl}
        vatHundredths={hundredths}
      />
    </div>,
    document.body,
  );
}
