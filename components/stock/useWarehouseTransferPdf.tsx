'use client';

import { useState } from 'react';
import toast from 'react-hot-toast';

import { LPO_PAGE_SELECTOR, waitForLpoPrintRoot } from '@/components/stock/LpoPdfHost';
import { WarehouseTransferPdfHost } from '@/components/stock/WarehouseTransferSheet';
import { quotationPdfBlob } from '@/lib/sales/downloadQuotationPdf';
import type { WarehouseTransferDetail } from '@/store/api/endpoints/transactions';
import { useLazyGetWarehouseTransferQuery } from '@/store/hooks';

const PDF_ROOT_ID = 'warehouse-transfer-pdf-root';

function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Downloads a transfer as a PDF. Render `pdfHost` once on the page; the sheet is laid out in it off screen. */
export function useWarehouseTransferPdf() {
  const [loadTransfer] = useLazyGetWarehouseTransferQuery();
  const [transfer, setTransfer] = useState<WarehouseTransferDetail | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const downloadPdf = async (id: string) => {
    if (downloadingId) return;
    setDownloadingId(id);
    try {
      const detail = await loadTransfer(id).unwrap();
      setTransfer(detail);
      const root = await waitForLpoPrintRoot(PDF_ROOT_ID);
      saveFile(await quotationPdfBlob(root, LPO_PAGE_SELECTOR), `${detail.transferNumber}.pdf`);
    } catch (error) {
      const message = (error as { data?: { error?: string } } | undefined)?.data?.error;
      toast.error(message ?? (error instanceof Error ? error.message : 'Could not download the PDF'));
    } finally {
      setTransfer(null);
      setDownloadingId(null);
    }
  };

  return {
    downloadPdf,
    downloadingId,
    pdfHost: <WarehouseTransferPdfHost transfer={transfer} rootId={PDF_ROOT_ID} />,
  };
}
