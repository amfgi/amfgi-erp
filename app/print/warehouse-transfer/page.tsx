'use client';

import { Suspense, useCallback, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';

import { WarehouseTransferSheet } from '@/components/stock/WarehouseTransferSheet';
import Spinner from '@/components/ui/Spinner';
import {
  WAREHOUSE_TRANSFER_PRINT_DONE,
  WAREHOUSE_TRANSFER_PRINT_ERROR,
} from '@/lib/print/openWarehouseTransferPrint';
import { prefersPrintWindow } from '@/lib/print/printEnvironment';
import { useGetWarehouseTransferQuery } from '@/store/hooks';

const LETTERHEAD_WAIT_MS = 10_000;

/** Resolves to false when the letterhead could not be loaded, so it is never left out unnoticed. */
function letterheadReady() {
  const started = Date.now();
  return new Promise<boolean>((resolve) => {
    const check = () => {
      const pads = [...document.querySelectorAll<HTMLImageElement>('.quotation-page > img')];
      if (pads.length > 0 && pads.every((pad) => pad.complete)) {
        resolve(pads.every((pad) => pad.naturalWidth > 0));
        return;
      }
      if (Date.now() - started > LETTERHEAD_WAIT_MS) {
        resolve(false);
        return;
      }
      window.setTimeout(check, 100);
    };
    // The pages settle over a few frames after the first paint.
    window.setTimeout(check, 400);
  });
}

function WarehouseTransferPrint() {
  const params = useSearchParams();
  const id = params.get('id') ?? '';
  const embed = params.get('embed') === '1';
  const { data: transfer, isError } = useGetWarehouseTransferQuery(id, { skip: !id });

  const notifyParent = useCallback(
    (type: string, message?: string) => {
      if (!embed || window.parent === window) return;
      window.parent.postMessage({ type, message }, window.location.origin);
    },
    [embed],
  );

  useEffect(() => {
    if (!id || isError) notifyParent(WAREHOUSE_TRANSFER_PRINT_ERROR, 'Warehouse transfer not found');
  }, [id, isError, notifyParent]);

  useEffect(() => {
    if (!transfer) return;
    const previousTitle = document.title;
    document.title = transfer.transferNumber;
    return () => {
      document.title = previousTitle;
    };
  }, [transfer]);

  useEffect(() => {
    if (!transfer) return;
    if (!embed && prefersPrintWindow()) return;
    let cancelled = false;
    void letterheadReady().then((ready) => {
      if (cancelled) return;
      if (!ready && embed) {
        notifyParent(
          WAREHOUSE_TRANSFER_PRINT_ERROR,
          'The letterhead could not be loaded. Refresh the page and try again.',
        );
        return;
      }
      window.print();
    });
    return () => {
      cancelled = true;
    };
  }, [transfer, embed, notifyParent]);

  useEffect(() => {
    if (!embed) return;
    const onAfterPrint = () => notifyParent(WAREHOUSE_TRANSFER_PRINT_DONE);
    window.addEventListener('afterprint', onAfterPrint);
    return () => window.removeEventListener('afterprint', onAfterPrint);
  }, [embed, notifyParent]);

  if (!id || isError) return embed ? null : <p className="p-6 text-sm">Warehouse transfer not found.</p>;
  if (!transfer) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Spinner size="lg" />
      </div>
    );
  }

  return (
    <div className="warehouse-transfer-print-root">
      <style>{`
        html, body { margin: 0; padding: 0; background: #ffffff; color-scheme: light; }
        @page { size: A4; margin: 0; }
        @media print {
          .screen-only { display: none !important; }
          html, body { height: auto !important; overflow: visible !important; }
          .quotation-pages { display: block !important; }
          .quotation-page { box-shadow: none !important; break-inside: avoid; break-after: page; }
          .quotation-page:last-child { break-after: auto; }
        }
        @media screen {
          body { background: #e5e7eb; }
          .print-toolbar { position: sticky; top: 0; z-index: 10; display: flex; gap: 12px; padding: 12px 20px; margin-bottom: 20px; background: #1e293b; }
          .print-toolbar button { padding: 8px 20px; border-radius: 6px; font-weight: 600; font-size: 14px; color: #fff; }
        }
      `}</style>
      {!embed ? (
        <div className="screen-only print-toolbar">
          <button type="button" onClick={() => window.print()} style={{ background: '#059669' }}>
            Print
          </button>
          <button type="button" onClick={() => window.close()} style={{ background: '#475569' }}>
            Close
          </button>
        </div>
      ) : null}
      <WarehouseTransferSheet transfer={transfer} />
    </div>
  );
}

export default function WarehouseTransferPrintPage() {
  return (
    <Suspense fallback={null}>
      <WarehouseTransferPrint />
    </Suspense>
  );
}
