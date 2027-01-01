'use client';

import { useState } from 'react';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import { useSession } from 'next-auth/react';
import toast from 'react-hot-toast';

import { DateField } from '@/components/ui/DateField';
import { Button } from '@/components/ui/shadcn/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';
import type { Report, ReportKind } from '@/lib/export/reportExport';
import type { DayRange, JobReportHead } from '@/lib/jobs/jobReports';
import { useCompanyCurrency } from '@/lib/money/useCompanyCurrency';
import type { Job } from '@/store/api/endpoints/jobs';

/** The company, job and customer every report of a job starts with. */
export function useJobReportHead(job: Pick<Job, 'jobNumber' | 'description' | 'customerName'> | undefined): Omit<JobReportHead, 'scope'> {
  const currencyCode = useCompanyCurrency();
  const { data: session } = useSession();
  return {
    companyName: session?.user?.activeCompanyName ?? '',
    jobNumber: job?.jobNumber ?? '',
    description: job?.description,
    customer: job?.customerName,
    currencyCode,
  };
}

/** Export menu of a job details tab: the tab's report as a PDF or an Excel file. */
export function JobExportMenu({ build, disabled = false }: {
  /** Makes the report when a file is asked for. */
  build: (kind: ReportKind) => Report | Promise<Report>;
  /** True while the tab is loading or could not be loaded. */
  disabled?: boolean;
}) {
  const [building, setBuilding] = useState(false);

  async function download(kind: ReportKind) {
    if (building) return;
    setBuilding(true);
    try {
      // Let the loader show before the work starts.
      await new Promise((resolve) => { window.setTimeout(resolve, 50); });
      const [{ buildReportExcel, buildReportPdf, reportFileName }, { downloadLedgerBlob }] = await Promise.all([
        import('@/lib/export/reportExport'),
        import('@/lib/accounting/ledgerExport'),
      ]);
      const report = await build(kind);
      const blob = kind === 'pdf' ? await buildReportPdf(report) : buildReportExcel(report);
      downloadLedgerBlob(blob, reportFileName(report, kind));
      toast.success(kind === 'pdf' ? 'PDF downloaded' : 'Excel downloaded');
    } catch {
      toast.error(kind === 'pdf' ? 'Could not make the PDF' : 'Could not make the Excel file');
    } finally {
      setBuilding(false);
    }
  }

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="secondary" size="sm" loading={building} disabled={disabled || building}>
          {building ? null : <Download className="size-4" />}
          Export
        </Button>
      </DropdownMenuTrigger>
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
  );
}

/** From and To of a dated list. Empty means all dates. The list and its export both follow it. */
export function JobDateRange({ value, onChange }: { value: DayRange; onChange: (next: DayRange) => void }) {
  const field = 'h-8 w-36 rounded-md px-2 text-xs';
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <label className="flex items-center gap-1.5">
        From
        <DateField className={field} value={value.from} max={value.to || undefined} onChange={(event) => onChange({ ...value, from: event.target.value })} />
      </label>
      <label className="flex items-center gap-1.5">
        To
        <DateField className={field} value={value.to} min={value.from || undefined} onChange={(event) => onChange({ ...value, to: event.target.value })} />
      </label>
      {value.from || value.to ? (
        <Button type="button" variant="ghost" size="sm" onClick={() => onChange({ from: '', to: '' })}>All dates</Button>
      ) : null}
    </div>
  );
}
