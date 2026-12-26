'use client';

import { useState, type FocusEvent } from 'react';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import toast from 'react-hot-toast';

import { Button } from '@/components/ui/shadcn/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/shadcn/tooltip';
import type { ChequeExportInput } from '@/lib/accounting/chequeExport';

/** Focus that comes back after the menu closes should not bring the tooltip up again. */
const keyboardFocusOnly = (event: FocusEvent<HTMLElement>) => {
  if (!event.currentTarget.matches(':focus-visible')) event.preventDefault();
};

/** Download icon of the Cheques page. The file holds the cheques the list shows. */
export default function ChequeExportMenu({ input }: { input: ChequeExportInput | null }) {
  const [building, setBuilding] = useState(false);

  async function download(kind: 'pdf' | 'xlsx') {
    if (!input || building) return;
    setBuilding(true);
    try {
      // Let the loader show before the work starts.
      await new Promise((resolve) => { window.setTimeout(resolve, 50); });
      const [{ buildChequeExcel, buildChequePdf, chequeFileName }, { downloadLedgerBlob }] = await Promise.all([
        import('@/lib/accounting/chequeExport'),
        import('@/lib/accounting/ledgerExport'),
      ]);
      const blob = kind === 'pdf' ? await buildChequePdf(input) : buildChequeExcel(input);
      downloadLedgerBlob(blob, chequeFileName(input, kind));
      toast.success(kind === 'pdf' ? 'PDF downloaded' : 'Excel downloaded');
    } catch {
      toast.error(kind === 'pdf' ? 'Could not make the PDF' : 'Could not make the Excel file');
    } finally {
      setBuilding(false);
    }
  }

  return (
    <TooltipProvider delayDuration={300}>
      <DropdownMenu modal={false}>
        <Tooltip>
          <TooltipTrigger asChild onFocus={keyboardFocusOnly}>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" size="icon" className="cursor-pointer" aria-label="Download" loading={building} disabled={!input || building}>
                {building ? null : <Download className="size-4" />}
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent className="z-100">Download</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" className="min-w-36">
          <DropdownMenuItem className="cursor-pointer pointer-coarse:py-2.5" onSelect={() => void download('pdf')}>
            <FileText className="size-4" />
            PDF
          </DropdownMenuItem>
          <DropdownMenuItem className="cursor-pointer pointer-coarse:py-2.5" onSelect={() => void download('xlsx')}>
            <FileSpreadsheet className="size-4" />
            Excel
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </TooltipProvider>
  );
}
