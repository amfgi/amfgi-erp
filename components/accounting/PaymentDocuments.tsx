'use client';

import { useCallback, useEffect, useState } from 'react';
import { Download, Eye, Trash2, X } from 'lucide-react';
import toast from 'react-hot-toast';

import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/shadcn/button';
import { openOnDoubleClick, RowActionsCell, RowActionsHead } from '@/components/ui/RowActions';
import { ListTable } from '@/components/ui/ListTable';
import { formatDate } from '@/lib/utils/formatters';
import { readApiJson } from '@/lib/utils/readApiResponse';
import { cn } from '@/lib/utils';

type DocumentKind = 'INVOICE' | 'BILL';

type DocumentRow = {
  id: string;
  fileName: string;
  extension: string;
  mimeType: string;
  sizeBytes: number;
  mediaUrl: string;
  createdAt: string;
};

type Props = {
  kind: DocumentKind;
  targetKey: string;
  canManage: boolean;
  onDialogChange?: (open: boolean) => void;
  className?: string;
  /** Heading and line under it. Defaults to Documents. */
  title?: string;
  description?: string;
};

export default function PaymentDocuments({ kind, targetKey, canManage, onDialogChange, className, title = 'Documents', description = 'Files saved for this record. Open it again later to view or download them.' }: Props) {
  const [files, setFiles] = useState<DocumentRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [selected, setSelected] = useState<File[]>([]);
  const [pendingDelete, setPendingDelete] = useState<DocumentRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  const query = `kind=${encodeURIComponent(kind)}&target=${encodeURIComponent(targetKey)}`;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/payment-documents?${query}`, { cache: 'no-store' });
      const json = await readApiJson<{ files?: DocumentRow[] }>(res);
      if (!res.ok || !json?.success) {
        toast.error(json?.error ?? 'Could not load documents');
        return;
      }
      setFiles(json.data?.files ?? []);
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    onDialogChange?.(uploadOpen || pendingDelete != null);
  }, [onDialogChange, pendingDelete, uploadOpen]);

  const upload = async () => {
    if (!canManage || uploading || selected.length === 0) return;
    setUploading(true);
    try {
      const body = new FormData();
      body.set('kind', kind);
      body.set('target', targetKey);
      for (const file of selected) body.append('files', file);
      const res = await fetch('/api/payment-documents', { method: 'POST', body });
      const json = await readApiJson<{ errors?: Array<{ fileName: string; message: string }> }>(res);
      if (!res.ok || !json?.success) {
        toast.error(json?.error ?? 'Upload failed');
        return;
      }
      const errors = json.data?.errors ?? [];
      if (errors.length > 0) toast.error(errors.map((error) => `${error.fileName}: ${error.message}`).join('\n'));
      else toast.success('Files uploaded');
      setSelected([]);
      setUploadOpen(false);
      await load();
    } finally {
      setUploading(false);
    }
  };

  const view = (file: DocumentRow) => window.open(file.mediaUrl, '_blank', 'noopener,noreferrer');

  const download = async (file: DocumentRow) => {
    const res = await fetch(`/api/payment-documents/${file.id}?${query}`);
    if (!res.ok) {
      const json = await readApiJson(res);
      toast.error(json?.error ?? 'Download failed');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.fileName;
    link.click();
    URL.revokeObjectURL(url);
  };

  const remove = async () => {
    if (!pendingDelete || deleting) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/payment-documents/${pendingDelete.id}?${query}`, { method: 'DELETE' });
      const json = await readApiJson(res);
      if (!res.ok || !json?.success) {
        toast.error(json?.error ?? 'Could not delete the file');
        return;
      }
      setPendingDelete(null);
      toast.success('File removed');
      await load();
    } finally {
      setDeleting(false);
    }
  };

  return (
    <section className={cn('flex flex-col gap-2 border-t border-border pt-3', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-medium text-foreground">{title}</h3>
          <p className="text-xs text-muted-foreground">{description}</p>
        </div>
        {canManage ? (
          <Button type="button" variant="outline" onClick={() => setUploadOpen(true)}>Upload files</Button>
        ) : null}
      </div>
      <ListTable className="rounded-lg border border-border bg-popover">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-border text-muted-foreground">
              <th className="px-3 py-2 font-medium">Name</th>
              <th className="px-3 py-2 font-medium">Type</th>
              <th className="px-3 py-2 font-medium">Uploaded</th>
              <RowActionsHead />
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td className="px-3 py-2 text-muted-foreground" colSpan={4}>Loading documents…</td></tr>
            ) : files.length === 0 ? (
              <tr><td className="px-3 py-2 text-muted-foreground" colSpan={4}>No documents yet.</td></tr>
            ) : files.map((file) => (
              <tr
                key={file.id}
                className={cn('border-b border-border/70', file.mediaUrl && 'cursor-pointer hover:bg-muted/40')}
                {...(file.mediaUrl ? openOnDoubleClick(() => view(file)) : undefined)}
              >
                <td className="px-3 py-2 font-medium">{file.fileName}</td>
                <td className="px-3 py-2 uppercase">{file.extension}</td>
                <td className="px-3 py-2">{formatDate(file.createdAt)}</td>
                <RowActionsCell
                  actions={[
                    Boolean(file.mediaUrl) && { label: 'View', icon: Eye, onClick: () => view(file) },
                    { label: 'Download', icon: Download, onClick: () => void download(file) },
                    canManage && { label: 'Delete', icon: Trash2, tone: 'danger', onClick: () => setPendingDelete(file) },
                  ]}
                />
              </tr>
            ))}
          </tbody>
        </table>
      </ListTable>

      <Modal
        isOpen={uploadOpen}
        onClose={() => {
          if (!uploading) {
            setUploadOpen(false);
            setSelected([]);
          }
        }}
        title="Upload files"
        description="The file name is saved as the document name."
        size="lg"
        actions={(
          <>
            <Button type="button" variant="outline" disabled={uploading} onClick={() => { setUploadOpen(false); setSelected([]); }}>Cancel</Button>
            <Button type="button" disabled={uploading || selected.length === 0} onClick={() => void upload()}>{uploading ? 'Uploading…' : 'Upload'}</Button>
          </>
        )}
      >
        <label className="flex flex-col gap-2 text-sm text-muted-foreground">
          Files
          <input
            type="file"
            multiple
            disabled={uploading}
            className="block w-full text-sm text-foreground file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-2 file:text-sm file:text-foreground"
            onChange={(event) => {
              const picked = Array.from(event.target.files ?? []);
              event.target.value = '';
              if (picked.length === 0) return;
              setSelected((current) => {
                const next = [...current];
                for (const file of picked) {
                  const alreadyAdded = next.some((item) => item.name === file.name && item.size === file.size && item.lastModified === file.lastModified);
                  if (!alreadyAdded) next.push(file);
                }
                return next;
              });
            }}
          />
        </label>
        {selected.length > 0 ? (
          <ul className="mt-4 flex flex-col gap-2 text-sm">
            {selected.map((file, index) => (
              <li key={`${file.name}-${file.size}-${file.lastModified}-${index}`} className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2">
                <span className="min-w-0 truncate">{file.name}</span>
                <button
                  type="button"
                  className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                  aria-label={`Remove ${file.name}`}
                  disabled={uploading}
                  onClick={() => setSelected((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                >
                  <X className="size-4" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-4 text-sm text-muted-foreground">PDF, images, Word, Excel, CSV, or TXT. Up to 10 files, 20 MB each.</p>
        )}
      </Modal>

      <Modal
        isOpen={pendingDelete != null}
        onClose={() => {
          if (!deleting) setPendingDelete(null);
        }}
        title="Delete file?"
        size="sm"
        actions={(
          <>
            <Button type="button" variant="outline" disabled={deleting} onClick={() => setPendingDelete(null)}>Cancel</Button>
            <Button type="button" variant="destructive" disabled={deleting} onClick={() => void remove()}>{deleting ? 'Deleting…' : 'Delete'}</Button>
          </>
        )}
      >
        <p className="text-sm text-muted-foreground">{`Remove "${pendingDelete?.fileName ?? ''}"? This cannot be undone.`}</p>
      </Modal>
    </section>
  );
}
