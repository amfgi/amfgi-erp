'use client';

import { useRef, useState, type ChangeEvent } from 'react';
import { FileText, ImageIcon, Trash2, Upload } from 'lucide-react';
import toast from 'react-hot-toast';

import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/shadcn/button';
import { materialCard, materialHeading, materialRow } from '@/components/materials/materialStyles';
import { extractApiErrorMessage, normalizeStoredFiles, type MaterialStoredFile } from '@/lib/materials/materialProfile';
import { cn } from '@/lib/utils';
import { driveStoredUrlToOpenUrl } from '@/lib/utils/googleDriveUrl';
import { readApiJson } from '@/lib/utils/readApiResponse';
import {
  useCreateMaterialLogMutation,
  useDeleteMaterialFileMutation,
  useUpdateMaterialMutation,
  type Material,
  type MaterialUpdateInput,
} from '@/store/hooks';

type AssetType = 'feature-image' | 'photo-gallery' | 'document';
type RemoveTarget = { type: AssetType; url: string; name: string };

const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp';
const DOCUMENT_ACCEPT = '.pdf,.doc,.docx,.xls,.xlsx,.txt,image/jpeg,image/png,image/webp';

export default function MaterialFiles({ material, canEdit }: { material: Material; canEdit: boolean }) {
  const [updateMaterial] = useUpdateMaterialMutation();
  const [deleteMaterialFile] = useDeleteMaterialFileMutation();
  const [createMaterialLog] = useCreateMaterialLogMutation();
  const [busy, setBusy] = useState<AssetType | 'remove' | null>(null);
  const [removing, setRemoving] = useState<RemoveTarget | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const pickType = useRef<AssetType>('feature-image');

  const photos = normalizeStoredFiles(material.photoGallery);
  const documents = normalizeStoredFiles(material.documentFiles);

  const log = (key: 'imageUrl' | 'photoGallery' | 'documentFiles', from: unknown, to: unknown) =>
    createMaterialLog({ materialId: material.id, action: 'updated', changes: { [key]: { from, to } } }).unwrap();

  /** Saves the uploaded files on the material, or takes them off Drive again when that fails. */
  const saveUploaded = async (uploaded: MaterialStoredFile[], data: MaterialUpdateInput) => {
    try {
      await updateMaterial({ id: material.id, data }).unwrap();
    } catch (error) {
      await Promise.allSettled(uploaded.map((file) => deleteMaterialFile({ materialId: material.id, url: file.url }).unwrap()));
      throw error;
    }
  };

  const pick = (type: AssetType) => {
    pickType.current = type;
    if (!inputRef.current) return;
    inputRef.current.accept = type === 'document' ? DOCUMENT_ACCEPT : IMAGE_ACCEPT;
    inputRef.current.multiple = type !== 'feature-image';
    inputRef.current.click();
  };

  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length === 0) return;
    const type = pickType.current;
    const uploaded: MaterialStoredFile[] = [];
    let failure: string | null = null;
    setBusy(type);
    try {
      for (const file of files) {
        const body = new FormData();
        body.append('file', file);
        body.append('materialName', material.name);
        body.append('materialId', material.id);
        body.append('assetType', type);
        const response = await fetch('/api/upload/material-asset', { method: 'POST', body });
        const json = await readApiJson<MaterialStoredFile>(response);
        if (!response.ok || !json?.success || !json.data) {
          failure = json?.error || `Could not upload ${file.name}`;
          break;
        }
        uploaded.push({ url: json.data.url, fileName: json.data.fileName, mimeType: json.data.mimeType });
      }
      // Keep the files that did upload, even when a later one failed.
      if (uploaded.length > 0) {
        if (type === 'feature-image') {
          const previous = material.imageUrl;
          await saveUploaded(uploaded, { imageUrl: uploaded[0].url });
          await log('imageUrl', previous ?? null, uploaded[0].url);
          if (previous) {
            await deleteMaterialFile({ materialId: material.id, url: previous }).unwrap().catch((error: unknown) => {
              failure = `The new photo is saved, but the old one is still in Google Drive. ${extractApiErrorMessage(error, '')}`.trim();
            });
          }
        } else if (type === 'photo-gallery') {
          await saveUploaded(uploaded, { photoGallery: [...photos, ...uploaded] });
          await log('photoGallery', photos.length, photos.length + uploaded.length);
        } else {
          await saveUploaded(uploaded, { documentFiles: [...documents, ...uploaded] });
          await log('documentFiles', documents.length, documents.length + uploaded.length);
        }
        toast.success(uploaded.length === 1 ? 'File added' : `${uploaded.length} files added`);
      }
      if (failure) toast.error(failure);
    } catch (error) {
      toast.error(extractApiErrorMessage(error, 'Could not save the file'));
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!removing) return;
    setBusy('remove');
    try {
      await deleteMaterialFile({ materialId: material.id, url: removing.url }).unwrap();
      if (removing.type === 'feature-image') await log('imageUrl', removing.url, null);
      else if (removing.type === 'photo-gallery') await log('photoGallery', photos.length, photos.length - 1);
      else await log('documentFiles', documents.length, documents.length - 1);
      toast.success('File removed');
      setRemoving(null);
    } catch (error) {
      toast.error(extractApiErrorMessage(error, 'Could not remove the file'));
    } finally {
      setBusy(null);
    }
  };

  const uploadButton = (type: AssetType, label: string) =>
    canEdit ? (
      <Button type="button" variant="secondary" size="sm" disabled={busy !== null} onClick={() => pick(type)}>
        <Upload className="size-4" />
        {busy === type ? 'Uploading…' : label}
      </Button>
    ) : null;

  const fileList = (files: MaterialStoredFile[], type: AssetType, empty: string) =>
    files.length === 0 ? (
      <p className="mt-3 text-sm text-muted-foreground">{empty}</p>
    ) : (
      <ul className="mt-2">
        {files.map((file) => (
          <li key={file.url} className={cn(materialRow, 'flex items-center gap-3 py-2 text-sm')}>
            {file.mimeType.startsWith('image/') ? (
              <ImageIcon className="size-4 shrink-0 text-muted-foreground" />
            ) : (
              <FileText className="size-4 shrink-0 text-muted-foreground" />
            )}
            <a href={(type === 'document' && driveStoredUrlToOpenUrl(file.url)) || file.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-foreground underline-offset-2 hover:underline">
              {file.fileName}
            </a>
            {canEdit ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Remove ${file.fileName}`}
                disabled={busy !== null}
                onClick={() => setRemoving({ type, url: file.url, name: file.fileName })}
              >
                <Trash2 className="size-4 text-muted-foreground" />
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    );

  return (
    <>
      <input ref={inputRef} type="file" className="hidden" aria-label="Choose files" onChange={(event) => void upload(event)} />

      <section className={cn(materialCard, 'p-5 sm:p-6')}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className={materialHeading}>Main photo</h2>
          <div className="flex gap-2">
            {uploadButton('feature-image', material.imageUrl ? 'Replace' : 'Upload')}
            {canEdit && material.imageUrl ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label="Remove main photo"
                disabled={busy !== null}
                onClick={() => setRemoving({ type: 'feature-image', url: material.imageUrl ?? '', name: 'the main photo' })}
              >
                <Trash2 className="size-4 text-muted-foreground" />
              </Button>
            ) : null}
          </div>
        </div>
        {material.imageUrl ? (
          <a href={material.imageUrl} target="_blank" rel="noreferrer" className="mt-3 block w-fit">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={material.imageUrl} alt={material.name} className="max-h-64 rounded-xl object-contain" />
          </a>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">No main photo.</p>
        )}
      </section>

      <section className={cn(materialCard, 'p-5 sm:p-6')}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className={materialHeading}>Photos</h2>
          {uploadButton('photo-gallery', 'Upload')}
        </div>
        {fileList(photos, 'photo-gallery', 'No photos.')}
      </section>

      <section className={cn(materialCard, 'p-5 sm:p-6')}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className={materialHeading}>Documents</h2>
          {uploadButton('document', 'Upload')}
        </div>
        {fileList(documents, 'document', 'No documents.')}
      </section>

      <Modal
        isOpen={removing !== null}
        onClose={() => setRemoving(null)}
        title="Remove file"
        size="sm"
        actions={
          <>
            <Button type="button" variant="outline" disabled={busy !== null} onClick={() => setRemoving(null)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" disabled={busy !== null} onClick={() => void remove()}>
              {busy === 'remove' ? 'Removing…' : 'Remove'}
            </Button>
          </>
        }
      >
        <p className="break-words text-sm text-muted-foreground">Remove {removing?.name} from this material? It is also deleted from Google Drive for good.</p>
      </Modal>
    </>
  );
}
