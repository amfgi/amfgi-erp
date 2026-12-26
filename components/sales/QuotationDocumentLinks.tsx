import { Download, Eye } from 'lucide-react';

import { openOnDoubleClick, RowActions } from '@/components/ui/RowActions';
import { driveStoredUrlToOpenUrl } from '@/lib/utils/googleDriveUrl';
import type { QuotationDocumentFile } from '@/store/api/endpoints/sales';

export function openQuotationDocument(viewerUrl: string) {
  window.open(driveStoredUrlToOpenUrl(viewerUrl) ?? viewerUrl, '_blank', 'noopener,noreferrer');
}

export default function QuotationDocumentLinks({
  files,
  emptyLabel = 'No quotation documents.',
}: {
  files: Array<Pick<QuotationDocumentFile, 'id' | 'typeName' | 'fileName' | 'viewerUrl' | 'note'>>;
  emptyLabel?: string;
}) {
  if (files.length === 0) {
    return <p className="text-sm text-muted-foreground">{emptyLabel}</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      {files.map((file) => (
        <div
          key={file.id}
          className="cursor-pointer rounded-xl border border-border bg-card px-4 py-3 hover:bg-muted/40"
          {...openOnDoubleClick(() => openQuotationDocument(file.viewerUrl))}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{file.typeName}</p>
              <p className="mt-0.5 truncate text-sm font-medium text-foreground">{file.fileName}</p>
              {file.note ? <p className="mt-1 text-sm text-muted-foreground">{file.note}</p> : null}
            </div>
            <RowActions
              actions={[
                { label: 'View', icon: Eye, onClick: () => openQuotationDocument(file.viewerUrl) },
                { label: 'Download', icon: Download, onClick: () => window.location.assign(`/api/sales/documents/${file.id}/download`) },
              ]}
            />
          </div>
        </div>
      ))}
    </div>
  );
}
