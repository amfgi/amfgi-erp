import { google } from 'googleapis';
import { Readable } from 'stream';
import { prisma } from '@/lib/db/prisma';
import { Prisma } from '@prisma/client';
import {
  readCompanyGoogleDriveFolderRegistry,
  writeCompanyGoogleDriveFolderRegistry,
} from '@/lib/utils/companyPrintTemplates';
import { driveFileIdToDisplayUrl } from '@/lib/utils/googleDriveUrl';
import { getGlobalGoogleDriveConfig } from '@/lib/utils/globalSettings';

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';
const FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';

export type DriveUploadFolderTarget = {
  companyId: string;
  rootFolderId: string;
  scope?: 'company' | 'global';
  folderPath?: Array<{
    key: string;
    name: string;
  }>;
};

function requireClientCredentials() {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new Error('Google OAuth client is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.');
  }
  return { clientId, clientSecret };
}

export function getGoogleDriveOAuthRedirectUri(origin: string): string {
  return `${origin.replace(/\/$/, '')}/api/settings/google-drive/oauth/callback`;
}

function createOAuthClient(origin?: string) {
  const { clientId, clientSecret } = requireClientCredentials();
  return new google.auth.OAuth2(
    clientId,
    clientSecret,
    origin ? getGoogleDriveOAuthRedirectUri(origin) : undefined,
  );
}

async function loadGlobalDriveOAuthRefreshToken(): Promise<string> {
  const config = await getGlobalGoogleDriveConfig();
  const refreshToken = config.refreshToken?.trim();
  if (!refreshToken) {
    throw new Error('Google Drive is not connected. Connect Google Drive from Settings > Drive first.');
  }
  return refreshToken;
}

async function getDriveClientForCompany(companyId: string) {
  void companyId;
  const refreshToken = await loadGlobalDriveOAuthRefreshToken();
  const oauth2Client = createOAuthClient();
  oauth2Client.setCredentials({
    refresh_token: refreshToken,
  });
  return google.drive({ version: 'v3', auth: oauth2Client });
}

function sanitizeFolderName(value: string, fallback: string): string {
  const trimmed = value
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return trimmed || fallback;
}

function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function ensureChildFolder(
  drive: ReturnType<typeof google.drive>,
  parentId: string,
  folderName: string,
): Promise<string> {
  const safeName = sanitizeFolderName(folderName, 'Folder');
  const query =
    `mimeType='${FOLDER_MIME_TYPE}' and trashed=false and ` +
    `'${escapeDriveQueryValue(parentId)}' in parents and name='${escapeDriveQueryValue(safeName)}'`;

  const existing = await drive.files.list({
    q: query,
    fields: 'files(id, name)',
    pageSize: 1,
    includeItemsFromAllDrives: true,
    supportsAllDrives: true,
  });

  const existingId = existing.data.files?.[0]?.id?.trim();
  if (existingId) return existingId;

  const created = await drive.files.create({
    requestBody: {
      name: safeName,
      mimeType: FOLDER_MIME_TYPE,
      parents: [parentId],
    },
    fields: 'id',
    supportsAllDrives: true,
  });

  const createdId = created.data.id?.trim();
  if (!createdId) {
    throw new Error(`Failed to create Drive folder "${safeName}".`);
  }
  return createdId;
}

async function renameFolderIfNeeded(
  drive: ReturnType<typeof google.drive>,
  folderId: string,
  folderName: string,
): Promise<void> {
  const safeName = sanitizeFolderName(folderName, 'Folder');
  try {
    await drive.files.update({
      fileId: folderId,
      requestBody: { name: safeName },
      fields: 'id',
      supportsAllDrives: true,
    });
  } catch {
    // If rename fails due to stale/missing folder id, caller will recreate on next upload.
  }
}

async function isFolderAccessible(
  drive: ReturnType<typeof google.drive>,
  folderId: string,
): Promise<boolean> {
  try {
    const res = await drive.files.get({
      fileId: folderId,
      fields: 'id, mimeType',
      supportsAllDrives: true,
    });
    return res.data.mimeType === FOLDER_MIME_TYPE;
  } catch {
    return false;
  }
}

async function ensureFolderPath(
  drive: ReturnType<typeof google.drive>,
  companyId: string,
  rootFolderId: string,
  scope: 'company' | 'global',
  folderPath: Array<{ key: string; name: string }>,
): Promise<string> {
  if (scope === 'global') {
    let currentFolderId = rootFolderId;
    for (const segment of folderPath) {
      const desiredName = sanitizeFolderName(segment.name, segment.key);
      currentFolderId = await ensureChildFolder(drive, currentFolderId, desiredName);
    }
    return currentFolderId;
  }

  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { name: true, printTemplates: true },
  });
  let currentPrintTemplates: unknown = company?.printTemplates;
  const registry = readCompanyGoogleDriveFolderRegistry(currentPrintTemplates);
  let currentFolderId = rootFolderId;
  let registryChanged = false;
  const scopedPath = [
    {
      key: 'drive-folder:company-scope',
      name: buildCompanyDriveFolderName(company?.name ?? 'Company', companyId),
    },
    ...folderPath,
  ];

  for (const segment of scopedPath) {
    const desiredName = sanitizeFolderName(segment.name, segment.key);
    const existing = registry[segment.key];
    if (existing?.folderId) {
      const existingAccessible = await isFolderAccessible(drive, existing.folderId);
      if (existingAccessible) {
        currentFolderId = existing.folderId;
        if (existing.folderName !== desiredName) {
          await renameFolderIfNeeded(drive, existing.folderId, desiredName);
          registry[segment.key] = { folderId: existing.folderId, folderName: desiredName };
          registryChanged = true;
        }
      } else {
        // Heal stale registry references (e.g. folder removed/inaccessible after account switch).
        currentFolderId = await ensureChildFolder(drive, currentFolderId, desiredName);
        registry[segment.key] = { folderId: currentFolderId, folderName: desiredName };
        registryChanged = true;
      }
      continue;
    }

    currentFolderId = await ensureChildFolder(drive, currentFolderId, desiredName);
    registry[segment.key] = { folderId: currentFolderId, folderName: desiredName };
    registryChanged = true;
  }

  if (registryChanged) {
    currentPrintTemplates = writeCompanyGoogleDriveFolderRegistry(currentPrintTemplates, registry);
    await prisma.company.update({
      where: { id: companyId },
      data: { printTemplates: currentPrintTemplates as Prisma.InputJsonValue },
    });
  }
  return currentFolderId;
}

export function buildEmployeeDriveFolderName(employeeName: string, employeeId: string): string {
  return sanitizeFolderName(`${employeeName} - ${employeeId}`, employeeId);
}

export function buildSupplierDriveFolderName(supplierName: string, supplierId: string): string {
  return sanitizeFolderName(`${supplierName || 'Supplier'} - ${supplierId}`, supplierId);
}

export function buildUserDriveFolderName(userName: string, userId: string): string {
  return sanitizeFolderName(`${userName || 'User'} - ${userId}`, userId);
}

export function buildCompanyDriveFolderName(companyName: string, companyId: string): string {
  return sanitizeFolderName(`${companyName || 'Company'} - ${companyId}`, companyId);
}

export function buildCustomerDriveFolderName(customerName: string, customerId: string): string {
  return sanitizeFolderName(`${customerName || 'Customer'} - ${customerId}`, customerId);
}

export function buildJobDriveFolderName(jobName: string, jobId: string): string {
  return sanitizeFolderName(`${jobName || 'Job'} - ${jobId}`, jobId);
}

export function buildSignedDeliveryNoteDriveFileName(
  deliveryNoteLabel: string,
  jobNumber: string,
  systemId: string,
  extension?: string,
): string {
  const base = sanitizeFolderName(
    `${deliveryNoteLabel} SIGN COPY OF - ${jobNumber || 'JOB'} - ${systemId}`,
    systemId,
  );
  const normalizedExt = extension?.trim().replace(/^\./, '');
  return normalizedExt ? `${base}.${normalizedExt}` : base;
}

export function explainGoogleDriveError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const normalized = message.toLowerCase();

  if (
    normalized.includes('invalid_grant') ||
    normalized.includes('token has been expired or revoked') ||
    normalized.includes('invalid credentials')
  ) {
    return 'Google Drive authorization expired or was revoked. Reconnect Google Drive from Settings and try again.';
  }

  if (
    normalized.includes('access_denied') ||
    normalized.includes('redirect_uri_mismatch')
  ) {
    return 'Google Drive OAuth configuration is incomplete. Check the authorized redirect URI in Google Cloud Console and reconnect from Settings.';
  }

  if (
    normalized.includes('file not found') ||
    normalized.includes('insufficient permission') ||
    normalized.includes('the user does not have sufficient permissions')
  ) {
    return 'Google Drive access is missing required permissions. Check the connected Google account and target folder permissions.';
  }

  return message;
}

export function createGoogleDriveAuthorizationUrl(origin: string, state: string): string {
  const oauth2Client = createOAuthClient(origin);
  return oauth2Client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: true,
    scope: [DRIVE_SCOPE],
    state,
  });
}

export async function exchangeGoogleDriveAuthorizationCode(params: {
  code: string;
  origin: string;
}): Promise<{ refreshToken: string; connectedEmail: string | null }> {
  const oauth2Client = createOAuthClient(params.origin);
  const { tokens } = await oauth2Client.getToken(params.code);
  oauth2Client.setCredentials(tokens);

  const refreshToken = tokens.refresh_token?.trim();
  if (!refreshToken) {
    throw new Error('Google did not return a refresh token. Reconnect again and make sure consent is granted.');
  }

  let connectedEmail: string | null = null;
  try {
    const oauth2 = google.oauth2({ version: 'v2', auth: oauth2Client });
    const me = await oauth2.userinfo.get();
    connectedEmail = me.data.email?.trim() || null;
  } catch {
    connectedEmail = null;
  }

  return { refreshToken, connectedEmail };
}

export async function uploadToDrive(
  buffer: Buffer,
  fileName: string,
  mimeType: string,
  target: DriveUploadFolderTarget,
): Promise<{ id: string; webViewLink: string; viewerUrl: string }> {
  const tryUpload = async (rootFolderId: string) => {
    const drive = await getDriveClientForCompany(target.companyId);
    const parentFolderId = await ensureFolderPath(
      drive,
      target.companyId,
      rootFolderId,
      target.scope ?? 'company',
      target.folderPath?.filter(Boolean) ?? [],
    );

    const res = await drive.files.create({
      requestBody: { name: fileName, parents: [parentFolderId] },
      media: { mimeType, body: Readable.from(buffer) },
      fields: 'id, webViewLink',
      supportsAllDrives: true,
    });

    const id = res.data.id?.trim();
    if (!id) throw new Error('Google Drive did not return a file id.');
    try {
      await drive.permissions.create({
        fileId: id,
        requestBody: { role: 'reader', type: 'anyone' },
        supportsAllDrives: true,
      });
    } catch (permissionError) {
      await drive.files.delete({ fileId: id, supportsAllDrives: true }).catch(() => undefined);
      throw permissionError;
    }

    return {
      id,
      webViewLink: res.data.webViewLink ?? '',
      viewerUrl: driveFileIdToDisplayUrl(id) ?? '',
    };
  };

  try {
    return await tryUpload(target.rootFolderId);
  } catch (error) {
    const envFolderId = process.env.GOOGLE_DRIVE_FOLDER_ID?.trim();
    const normalized = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
    const permissionLikeError =
      normalized.includes('insufficient permission') ||
      normalized.includes('the user does not have sufficient permissions') ||
      normalized.includes('file not found');
    if (permissionLikeError && envFolderId && envFolderId !== target.rootFolderId) {
      try {
        return await tryUpload(envFolderId);
      } catch (fallbackError) {
        throw new Error(explainGoogleDriveError(fallbackError));
      }
    }
    throw new Error(explainGoogleDriveError(error));
  }
}

export async function downloadDriveFile(companyId: string, driveFileId: string): Promise<Buffer> {
  try {
    const drive = await getDriveClientForCompany(companyId);
    const res = await drive.files.get(
      { fileId: driveFileId, alt: 'media', supportsAllDrives: true },
      { responseType: 'arraybuffer' },
    );
    const data = res.data as ArrayBuffer | Buffer | Uint8Array;
    if (Buffer.isBuffer(data)) return data;
    if (data instanceof Uint8Array) return Buffer.from(data);
    return Buffer.from(data);
  } catch (error) {
    throw new Error(explainGoogleDriveError(error));
  }
}

function driveFileIsGone(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = 'code' in error ? Number((error as { code?: unknown }).code) : NaN;
  if (code === 404) return true;
  const message = error instanceof Error ? error.message : String(error);
  return message.toLowerCase().includes('file not found');
}

/** The folders a file is in, or null when the file is gone. */
export async function getDriveFileParents(driveId: string, companyId: string): Promise<string[] | null> {
  try {
    const drive = await getDriveClientForCompany(companyId);
    const res = await drive.files.get({ fileId: driveId, fields: 'id, parents', supportsAllDrives: true });
    return res.data.parents ?? [];
  } catch (error) {
    if (driveFileIsGone(error)) return null;
    throw new Error(explainGoogleDriveError(error));
  }
}

export async function deleteFromDrive(
  driveId: string,
  companyId: string,
  options?: { missingOk?: boolean },
): Promise<void> {
  try {
    const drive = await getDriveClientForCompany(companyId);
    await drive.files.delete({ fileId: driveId, supportsAllDrives: true });
  } catch (error) {
    if (options?.missingOk && driveFileIsGone(error)) return;
    throw new Error(explainGoogleDriveError(error));
  }
}

export async function moveDriveFile(
  driveId: string,
  fileName: string,
  target: DriveUploadFolderTarget,
): Promise<{ id: string; viewerUrl: string }> {
  try {
    const drive = await getDriveClientForCompany(target.companyId);
    const parentFolderId = await ensureFolderPath(
      drive,
      target.companyId,
      target.rootFolderId,
      target.scope ?? 'company',
      target.folderPath?.filter(Boolean) ?? [],
    );

    const existing = await drive.files.get({
      fileId: driveId,
      fields: 'id, name, parents',
      supportsAllDrives: true,
    });

    const currentName = existing.data.name?.trim() || '';
    const currentParents = existing.data.parents?.filter(Boolean) ?? [];
    const currentExtMatch = currentName.match(/\.([a-zA-Z0-9]+)$/);
    const desiredHasExt = /\.[a-zA-Z0-9]+$/.test(fileName);
    const nextName = desiredHasExt
      ? `${sanitizeFolderName(fileName.replace(/\.[a-zA-Z0-9]+$/, ''), driveId)}${fileName.slice(fileName.lastIndexOf('.'))}`
      : `${sanitizeFolderName(fileName, driveId)}${currentExtMatch?.[1] ? `.${currentExtMatch[1]}` : ''}`;

    await drive.files.update({
      fileId: driveId,
      addParents: currentParents.includes(parentFolderId) ? undefined : parentFolderId,
      removeParents: currentParents.filter((parentId) => parentId !== parentFolderId).join(',') || undefined,
      requestBody: { name: nextName },
      fields: 'id',
      supportsAllDrives: true,
    });

    return {
      id: driveId,
      viewerUrl: driveFileIdToDisplayUrl(driveId) ?? '',
    };
  } catch (error) {
    throw new Error(explainGoogleDriveError(error));
  }
}

export async function validateDriveFolderAccess(rootFolderId: string): Promise<void> {
  const folderId = rootFolderId.trim();
  if (!folderId) throw new Error('Drive folder ID is required');
  try {
    const drive = await getDriveClientForCompany('global');
    const res = await drive.files.get({
      fileId: folderId,
      fields: 'id, mimeType',
      supportsAllDrives: true,
    });
    const mimeType = res.data.mimeType?.trim();
    if (mimeType !== FOLDER_MIME_TYPE) {
      throw new Error('Configured Drive ID is not a folder');
    }
  } catch (error) {
    throw new Error(explainGoogleDriveError(error));
  }
}
