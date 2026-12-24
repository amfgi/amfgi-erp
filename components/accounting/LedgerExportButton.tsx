'use client';

import { useCallback, useState } from 'react';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import toast from 'react-hot-toast';

import { DateField } from '@/components/ui/DateField';
import Modal from '@/components/ui/Modal';
import Spinner from '@/components/ui/Spinner';
import { Button } from '@/components/ui/shadcn/button';
import type { LedgerExportInput } from '@/lib/accounting/ledgerExport';

type ExportKind = 'pdf' | 'xlsx';

/**
 * Export window of the account QuickReport. The dates are the ones of the page, so the file and the list
 * always hold the same entries. The file is built in full first, then downloaded.
 */
export default function LedgerExportButton({
  input,
  from,
  to,
  onFromChange,
  onToChange,
}: {
  /** Null while the entries of the chosen dates are loading or could not be loaded. */
  input: LedgerExportInput | null;
  from: string;
  to: string;
  onFromChange: (value: string) => void;
  onToChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [building, setBuilding] = useState<ExportKind | null>(null);

  const close = useCallback(() => setOpen(false), []);

  async function exportFile(kind: ExportKind) {
    if (!input || building) return;
    setOpen(false);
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
      <Button type="button" variant="outline" loading={building != null} onClick={() => setOpen(true)}>
        {building ? null : <Download className="size-4" />}
        Export
      </Button>
      <Modal
        isOpen={open}
        onClose={close}
        title="Export ledger"
        description="Only entries between these dates go in the file. The list on the page shows the same dates."
        size="sm"
        actions={(
          <>
            <Button type="button" variant="outline" disabled={!input} onClick={() => void exportFile('xlsx')}><FileSpreadsheet className="size-4" />Excel</Button>
            <Button type="button" disabled={!input} onClick={() => void exportFile('pdf')}><FileText className="size-4" />PDF</Button>
          </>
        )}
      >
        <div className="flex flex-wrap gap-3">
          <label className="text-xs font-medium text-muted-foreground">From
            <DateField className="mt-1 w-40" value={from} onChange={(event) => onFromChange(event.target.value)} />
          </label>
          <label className="text-xs font-medium text-muted-foreground">To
            <DateField className="mt-1 w-40" value={to} onChange={(event) => onToChange(event.target.value)} />
          </label>
        </div>
        <p className="mt-3 text-sm text-muted-foreground">
          {from && to && from > to
            ? 'The To date is before the From date.'
            : input ? `${input.rows.length} ${input.rows.length === 1 ? 'entry' : 'entries'} in these dates.` : 'Choose both dates to load the entries.'}
        </p>
      </Modal>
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
