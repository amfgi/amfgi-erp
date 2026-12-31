'use client';

import { useState } from 'react';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import toast from 'react-hot-toast';

import Spinner from '@/components/ui/Spinner';
import { Button } from '@/components/ui/shadcn/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';
import type { LedgerExportInput } from '@/lib/accounting/ledgerExport';

type ExportKind = 'pdf' | 'xlsx';

/**
 * Export menu of the account QuickReport. The file holds the entries the page shows for its own dates.
 * It is built in full first, then downloaded.
 */
export default function LedgerExportButton({
  input,
}: {
  /** Null while the entries of the page's dates are loading or could not be loaded. */
  input: LedgerExportInput | null;
}) {
  const [building, setBuilding] = useState<ExportKind | null>(null);

  async function exportFile(kind: ExportKind) {
    if (!input || building) return;
    setBuilding(kind);
    try {
      // Let the loader show before the work starts.
      await new Promise((resolve) => { window.setTimeout(resolve, 50); });
      const { buildLedgerExcel, buildLedgerPdf, downloadLedgerBlob, ledgerFileName } = await import('@/lib/accounting/ledgerExport');
      const blob = kind === 'pdf' ? await buildLedgerPdf(input) : await buildLedgerExcel(input);
      downloadLedgerBlob(blob, ledgerFileName(input, kind));
      toast.success(kind === 'pdf' ? 'PDF downloaded' : 'Excel downloaded');
    } catch {
      toast.error(kind === 'pdf' ? 'Could not make the PDF' : 'Could not make the Excel file');
    } finally {
      setBuilding(null);
    }
  }

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="outline" loading={building != null} disabled={!input || building != null}>
            {building ? null : <Download className="size-4" />}
            Export
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-36">
          <DropdownMenuItem className="cursor-pointer pointer-coarse:py-2.5" onSelect={() => void exportFile('pdf')}>
            <FileText className="size-4" />
            PDF
          </DropdownMenuItem>
          <DropdownMenuItem className="cursor-pointer pointer-coarse:py-2.5" onSelect={() => void exportFile('xlsx')}>
            <FileSpreadsheet className="size-4" />
            Excel
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {building ? (
        <div role="status" className="fixed inset-0 z-100 flex items-center justify-center bg-black/40">
          <div className="flex items-center gap-3 rounded-xl border border-border bg-popover px-5 py-4 text-sm font-medium text-popover-foreground shadow-lg">
            <Spinner size="sm" />
            {building === 'pdf' ? 'Making the PDF…' : 'Making the Excel file…'}
          </div>
        </div>
      ) : null}
    </>
  );
}
