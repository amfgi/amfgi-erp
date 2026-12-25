import { randomUUID } from 'crypto';

import { prisma } from '@/lib/db/prisma';
import {
  EXTRA_FILE_MAX_BYTES,
  EXTRA_FILE_MAX_COUNT,
  extraFileBaseName,
  extraFileExtension,
  extraFileStorageName,
  isAllowedExtraFile,
} from '@/lib/hr/employeeExtraFiles';
import { warehouseTransferForFiles } from '@/lib/stock/warehouseTransferAccess';
import { warehouseTransferNumber } from '@/lib/stock/warehouseTransferConstants';
import { supplierUploadCountError } from '@/lib/suppliers/supplierFolders';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';
import { deleteFromDrive, uploadToDrive } from '@/lib/utils/googleDrive';
import { driveFileIdToOpenUrl } from '@/lib/utils/googleDriveUrl';
import { getEffectiveGoogleDriveRootFolderId } from '@/lib/utils/globalSettings';

const fileSelect = {
  id: true,
  fileName: true,
  extension: true,
  mimeType: true,
  sizeBytes: true,
  createdAt: true,
} as const;

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await warehouseTransferForFiles(id, 'view');
  if (!access.ok) return access.response;

  const files = await prisma.warehouseTransferFile.findMany({
    where: { companyId: access.transfer.companyId, transferId: access.transfer.id },
    select: fileSelect,
    orderBy: { createdAt: 'desc' },
  });
  return successResponse({ files });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await warehouseTransferForFiles(id, 'change');
  if (!access.ok) return access.response;

  const formData = await req.formData();
  const files = formData.getAll('files').filter((entry): entry is File => entry instanceof File && entry.size > 0);
  const countError = supplierUploadCountError(files.length, EXTRA_FILE_MAX_COUNT);
  if (countError) return errorResponse(countError, 400);

  const folderId = await getEffectiveGoogleDriveRootFolderId();
  if (!folderId) return errorResponse('Google Drive folder not configured', 500);

  const created: Array<{ id: string; fileName: string }> = [];
  const errors: Array<{ fileName: string; message: string }> = [];
  const transfer = access.transfer;

  for (const file of files) {
    const fileName = extraFileBaseName(file.name);
    if (!fileName || !isAllowedExtraFile(fileName)) {
      errors.push({ fileName: fileName || file.name, message: 'Allowed types: PDF, images, Word, Excel, CSV, TXT' });
      continue;
    }
    if (file.size > EXTRA_FILE_MAX_BYTES) {
      errors.push({ fileName, message: 'File size must not exceed 20 MB' });
      continue;
    }

    const extension = extraFileExtension(fileName);
    const storageName = extraFileStorageName(fileName, randomUUID().slice(0, 8));
    let driveFileId = '';
    try {
      const uploaded = await uploadToDrive(
        Buffer.from(await file.arrayBuffer()),
        storageName,
        file.type || 'application/octet-stream',
        {
          companyId: transfer.companyId,
          rootFolderId: folderId,
          folderPath: [
            { key: 'drive-folder:warehouse-transfers-root', name: 'Warehouse transfers' },
            {
              key: `drive-folder:warehouse-transfer:${transfer.id}`,
              name: `${warehouseTransferNumber(transfer.number)} - ${transfer.id}`,
            },
          ],
        },
      );
      driveFileId = uploaded.id;
      const row = await prisma.warehouseTransferFile.create({
        data: {
          companyId: transfer.companyId,
          transferId: transfer.id,
          fileName,
          extension,
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          mediaUrl: driveFileIdToOpenUrl(uploaded.id) ?? uploaded.viewerUrl,
          driveFileId: uploaded.id,
        },
        select: { id: true, fileName: true },
      });
      created.push(row);
    } catch (error) {
      if (driveFileId) {
        try {
          await deleteFromDrive(driveFileId, transfer.companyId);
        } catch (cleanupError) {
          console.error('Failed to remove warehouse transfer file after save error:', cleanupError);
        }
      }
      errors.push({
        fileName,
        message: error instanceof Error ? error.message : 'Upload failed',
      });
    }
  }

  if (created.length === 0) {
    return errorResponse(errors[0]?.message ?? 'Upload failed', 400);
  }
  return successResponse({ created, errors });
}
