'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

import LpoPrintSheet from '@/components/stock/LpoPrintSheet';
import type { LocalPurchaseOrderDetail } from '@/store/hooks';

export function waitForLpoPrintRoot(id: string) {
  return new Promise<HTMLElement>((resolve, reject) => {
    const started = performance.now();
    const check = () => {
      const root = document.getElementById(id);
      const page = root?.querySelector<HTMLElement>('.lpo-page');
      if (root && page && page.offsetHeight > 0) {
        resolve(root);
        return;
      }
      if (performance.now() - started > 1500) {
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
  useEffect(() => setMounted(true), []);
  if (!order || !mounted) return null;
  return createPortal(
    <div id={rootId} className="pointer-events-none fixed left-0 top-0 -z-10 h-0 w-[210mm] overflow-hidden" aria-hidden>
      <LpoPrintSheet order={order} />
    </div>,
    document.body,
  );
}
