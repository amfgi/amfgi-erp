'use client';

import { useCallback, useEffect, useState } from 'react';
import { Download, Eye, Trash2, X } from 'lucide-react';
import toast from 'react-hot-toast';

import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/shadcn/button';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import { EXTRA_FILE_MAX_COUNT, formatExtraFileSize } from '@/lib/hr/employeeExtraFiles';
import { CUSTOMER_FOLDERS, customerFolderLabel, customerUploadCountError, type CustomerFolderKey } from '@/lib/customers/customerFolders';
import { cn } from '@/lib/utils';
import { formatDate } from '@/lib/utils/formatters';
import { readApiJson } from '@/lib/utils/readApiResponse';

type FileRow = {
  id: string;
  folder: string;
  fileName: string;
  extension: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
};

type Props = {
  customerId: string;
  folder: CustomerFolderKey;
  onFolderChange: (folder: CustomerFolderKey) => void;
  canEdit: boolean;
  licenseLine: string | null;
  trnLine: string | null;
  editHref: string;
  onEdit: () => void;
};

function previewKind(extension: string): 'image' | 'pdf' | 'text' | 'download' {
  const ext = extension.toLowerCase();
  if (['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext)) return 'image';
  if (ext === 'pdf') return 'pdf';
  if (ext === 'csv' || ext === 'txt') return 'text';
  return 'download';
}

async function fileBlob(customerId: string, file: FileRow) {
  const res = await fetch(`/api/customers/${customerId}/files/${file.id}`);
  if (!res.ok) {
    const json = await readApiJson(res);
    throw new Error(json?.error ?? 'Download failed');
  }
  return res.blob();
}

function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.hidden = true;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function CustomerDocuments({ customerId, folder, onFolderChange, canEdit, licenseLine, trnLine, editHref, onEdit }: Props) {
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [files, setFiles] = useState<FileRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [selected, setSelected] = useState<File[]>([]);
  const [uploadNote, setUploadNote] = useState('');
  const [uploading, setUploading] = useState(false);
  const [viewing, setViewing] = useState<FileRow | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewText, setPreviewText] = useState('');
  const [pendingDelete, setPendingDelete] = useState<FileRow | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/customers/${customerId}/files?folder=${encodeURIComponent(folder)}`, { cache: 'no-store' });
      const json = await readApiJson<{ counts?: Record<string, number>; files?: FileRow[] }>(res);
      if (!res.ok || !json?.success) {
        toast.error(json?.error ?? 'Could not load files');
        return;
      }
      setCounts(json.data?.counts ?? {});
      setFiles(json.data?.files ?? []);
    } finally {
      setLoading(false);
    }
  }, [folder, customerId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const closePreview = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setPreviewText('');
    setViewing(null);
  };

  const openPreview = async (file: FileRow) => {
    setViewing(file);
    setPreviewText('');
    setPreviewUrl(null);
    const kind = previewKind(file.extension);
    if (kind === 'download') return;
    try {
      const blob = await fileBlob(customerId, file);
      if (kind === 'text') {
        setPreviewText(await blob.text());
        return;
      }
      setPreviewUrl(URL.createObjectURL(blob));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not preview the file');
    }
  };

  const download = async (file: FileRow) => {
    try {
      saveBlob(await fileBlob(customerId, file), file.fileName);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Download failed');
    }
  };

  const upload = async () => {
    if (!canEdit || uploading || selected.length === 0) return;
    const countError = customerUploadCountError(selected.length, EXTRA_FILE_MAX_COUNT);
    if (countError) {
      setUploadNote(countError);
      return;
    }
    setUploading(true);
    setUploadNote('');
    try {
      const body = new FormData();
      body.append('folder', folder);
      for (const file of selected) body.append('files', file);
      const res = await fetch(`/api/customers/${customerId}/files`, { method: 'POST', body });
      const json = await readApiJson<{ created?: Array<{ fileName: string }>; errors?: Array<{ fileName: string; message: string }> }>(res);
      const errors = json?.data?.errors ?? [];
      if (!res.ok || !json?.success) {
        setUploadNote(json?.error ?? 'Upload failed');
        return;
      }
      if (errors.length > 0) {
        setUploadNote(errors.map((error) => `${error.fileName}: ${error.message}`).join('\n'));
        setSelected([]);
        await load();
        return;
      }
      setSelected([]);
      setUploadOpen(false);
      toast.success('Files uploaded');
      await load();
    } finally {
      setUploading(false);
    }
  };

  const remove = async () => {
    if (!pendingDelete || deleting) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/customers/${customerId}/files/${pendingDelete.id}`, { method: 'DELETE' });
      const json = await readApiJson(res);
      if (!res.ok || !json?.success) {
        setDeleteError(json?.error ?? 'Could not delete the file');
        return;
      }
      if (viewing?.id === pendingDelete.id) closePreview();
      setPendingDelete(null);
      toast.success('File removed');
      await load();
    } finally {
      setDeleting(false);
    }
  };

  const compliance =
    folder === 'trade_license' ? licenseLine : folder === 'trn' ? trnLine : null;

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Documents</h2>
          <p className="text-sm text-muted-foreground">Trade license, tax, contracts, LPOs, and payment papers, stored in Google Drive.</p>
        </div>
        {canEdit ? (
          <Button type="button" size="sm" onClick={() => setUploadOpen(true)}>
            Upload files
          </Button>
        ) : null}
      </div>

      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {CUSTOMER_FOLDERS.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => onFolderChange(item.key)}
            className={cn(
              'rounded-xl border px-3 py-2.5 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50',
              folder === item.key ? 'border-emerald-500/50 bg-emerald-500/10' : 'border-border bg-card hover:bg-muted/40',
            )}
          >
            <span className="block text-sm font-medium">{item.label}</span>
            <span className="mt-0.5 block text-xs tabular-nums text-muted-foreground">{counts[item.key] ?? 0} files</span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {compliance ? (
            <>
              {compliance}{' '}
              {canEdit ? (
                <button type="button" className="font-medium text-foreground underline-offset-2 hover:underline" data-nav-href={editHref} onClick={onEdit}>
                  Edit
                </button>
              ) : null}
            </>
          ) : (
            customerFolderLabel(folder)
          )}
        </p>
      </div>

      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="bg-muted/50 text-[11px] uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Name</th>
              <th className="px-3 py-2 font-medium">Type</th>
              <th className="px-3 py-2 font-medium">Size</th>
              <th className="px-3 py-2 font-medium">Uploaded</th>
              <th className="px-3 py-2 font-medium"> </th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              Array.from({ length: 3 }).map((_, index) => (
                <tr key={`skeleton-${index}`} className="border-t border-border">
                  <td colSpan={5} className="px-3 py-2.5">
                    <Skeleton className="h-5 w-full" />
                  </td>
                </tr>
              ))
            ) : files.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-sm text-muted-foreground">
                  No files in this folder.
                </td>
              </tr>
            ) : (
              files.map((file) => (
                <tr key={file.id} className="border-t border-border">
                  <td className="max-w-[16rem] truncate px-3 py-2 font-medium">{file.fileName}</td>
                  <td className="px-3 py-2 font-mono text-xs uppercase">{file.extension}</td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">{formatExtraFileSize(file.sizeBytes)}</td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">{formatDate(file.createdAt)}</td>
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-1">
                      <Button type="button" size="icon" variant="ghost" aria-label={`Preview ${file.fileName}`} onClick={() => void openPreview(file)}>
                        <Eye className="size-4" />
                      </Button>
                      <Button type="button" size="icon" variant="ghost" aria-label={`Download ${file.fileName}`} onClick={() => void download(file)}>
                        <Download className="size-4" />
                      </Button>
                      {canEdit ? (
                        <Button type="button" size="icon" variant="ghost" aria-label={`Delete ${file.fileName}`} onClick={() => { setDeleteError(''); setPendingDelete(file); }}>
                          <Trash2 className="size-4" />
                        </Button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <Modal
        isOpen={uploadOpen}
        onClose={() => {
          if (!uploading) {
            setUploadOpen(false);
            setSelected([]);
            setUploadNote('');
          }
        }}
        title={`Upload to ${customerFolderLabel(folder)}`}
        description="Every file in this request is stored in the selected folder."
        size="lg"
        actions={
          <>
            <Button type="button" variant="outline" disabled={uploading} onClick={() => { setUploadOpen(false); setSelected([]); setUploadNote(''); }}>
              Cancel
            </Button>
            <Button type="button" disabled={uploading || selected.length === 0} onClick={() => void upload()}>
              {uploading ? 'Uploading…' : 'Upload'}
            </Button>
          </>
        }
      >
        <label className="block space-y-2">
          <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Files</span>
          <input
            type="file"
            multiple
            disabled={uploading}
            className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1.5 file:text-sm"
            onChange={(event) => {
              const picked = Array.from(event.target.files ?? []);
              event.target.value = '';
              if (picked.length === 0) return;
              setSelected((current) => {
                const next = [...current];
                for (const file of picked) {
                  const already = next.some((item) => item.name === file.name && item.size === file.size && item.lastModified === file.lastModified);
                  if (!already) next.push(file);
                }
                if (next.length > EXTRA_FILE_MAX_COUNT) {
                  setUploadNote(`Upload at most ${EXTRA_FILE_MAX_COUNT} files at once`);
                  return current;
                }
                setUploadNote('');
                return next;
              });
            }}
          />
        </label>
        {uploadNote ? <p className="mt-3 whitespace-pre-wrap text-sm text-destructive">{uploadNote}</p> : null}
        {selected.length > 0 ? (
          <ul className="mt-3 space-y-1 text-sm">
            {selected.map((file, index) => (
              <li key={`${file.name}-${file.size}-${file.lastModified}`} className="flex items-center justify-between gap-2 rounded-md border border-border px-2 py-1">
                <span className="min-w-0 truncate">{file.name}</span>
                <button
                  type="button"
                  className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
                  aria-label={`Remove ${file.name}`}
                  disabled={uploading}
                  onClick={() => setSelected((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                >
                  <X className="size-4" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">PDF, images, Word, Excel, CSV, or TXT. Up to 10 files, 20 MB each.</p>
        )}
      </Modal>

      <Modal
        isOpen={Boolean(viewing)}
        onClose={closePreview}
        title={viewing?.fileName ?? 'File'}
        size="lg"
        actions={
          <>
            <Button type="button" variant="outline" onClick={closePreview}>
              Close
            </Button>
            {viewing ? (
              <Button type="button" variant="secondary" onClick={() => void download(viewing)}>
                Download
              </Button>
            ) : null}
          </>
        }
      >
        {viewing && previewKind(viewing.extension) === 'image' && previewUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={previewUrl} alt={viewing.fileName} className="max-h-[60vh] w-full object-contain" />
        ) : null}
        {viewing && previewKind(viewing.extension) === 'pdf' && previewUrl ? (
          <iframe title={viewing.fileName} src={previewUrl} className="h-[60vh] w-full rounded-md border border-border" />
        ) : null}
        {viewing && previewKind(viewing.extension) === 'text' ? (
          <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap text-xs">{previewText || 'Loading…'}</pre>
        ) : null}
        {viewing && previewKind(viewing.extension) === 'download' ? (
          <p className="text-sm text-muted-foreground">This file can be downloaded.</p>
        ) : null}
      </Modal>

      <Modal isOpen={Boolean(pendingDelete)} onClose={() => { if (!deleting) { setPendingDelete(null); setDeleteError(''); } }} title="Delete file">
        <p className="text-sm text-muted-foreground">
          Remove <span className="font-medium text-foreground">{pendingDelete?.fileName}</span> from this customer?
        </p>
        {deleteError ? <p className="mt-3 text-sm text-destructive">{deleteError}</p> : null}
        <div className="mt-4 flex gap-2">
          <Button type="button" variant="outline" className="flex-1" disabled={deleting} onClick={() => setPendingDelete(null)}>
            Cancel
          </Button>
          <Button type="button" variant="destructive" className="flex-1" disabled={deleting} onClick={() => void remove()}>
            {deleting ? 'Deleting…' : 'Delete'}
          </Button>
        </div>
      </Modal>
    </section>
  );
}
