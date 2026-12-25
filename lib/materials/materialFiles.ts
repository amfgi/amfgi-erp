import type { GoogleDriveFolderRegistry } from '@/lib/utils/companyPrintTemplates';
import { extractGoogleDriveFileId } from '@/lib/utils/googleDriveUrl';

const MIME_BY_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  txt: 'text/plain',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

/** Browsers send no type for Word and Excel files on a computer without Office, so the name decides then. */
export function materialAssetMimeType(type: string, fileName: string): string {
  if (type && type !== 'application/octet-stream') return type;
  const extension = fileName.includes('.') ? fileName.slice(fileName.lastIndexOf('.') + 1).toLowerCase() : '';
  return MIME_BY_EXTENSION[extension] ?? type;
}

/** The Drive file behind a saved link, or null when the link is not a Google Drive one. */
export function materialDriveFileId(url: string): string | null {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return null;
  }
  if (host !== 'drive.google.com' && !host.endsWith('.googleusercontent.com')) return null;
  return extractGoogleDriveFileId(url);
}

/** Folders that hold only this app's material uploads. The two without an id are from older uploads. */
export function materialDriveFolderIds(registry: GoogleDriveFolderRegistry, materialId: string): string[] {
  return [
    `drive-folder:company:material:${materialId}:photos`,
    `drive-folder:company:material:${materialId}:documents`,
    'drive-folder:company:material:photos',
    'drive-folder:company:material:documents',
  ].flatMap((key) => (registry[key] ? [registry[key].folderId] : []));
}

/** The saved list without the file, or null when the file is not in it. */
export function withoutMaterialFile(value: unknown, url: string): unknown[] | null {
  if (!Array.isArray(value)) return null;
  const next = value.filter((file) => (file as { url?: unknown } | null)?.url !== url);
  return next.length === value.length ? null : next;
}
