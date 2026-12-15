import { randomUUID } from 'crypto';

import { auth } from '@/auth';
import { canEditSuppliers, canViewSuppliers } from '@/lib/auth/supplierAccess';
import { prisma } from '@/lib/db/prisma';
import {
  EXTRA_FILE_MAX_BYTES,
  EXTRA_FILE_MAX_COUNT,
  extraFileBaseName,
  extraFileExtension,
  extraFileStorageName,
  isAllowedExtraFile,
} from '@/lib/hr/employeeExtraFiles';
import {
  SUPPLIER_FOLDERS,
  isSupplierFolder,
  supplierFolderLabel,
  supplierUploadCountError,
  type SupplierFolderKey,
} from '@/lib/suppliers/supplierFolders';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';
import { buildSupplierDriveFolderName, deleteFromDrive, uploadToDrive } from '@/lib/utils/googleDrive';
import { driveFileIdToOpenUrl } from '@/lib/utils/googleDriveUrl';
import { getEffectiveGoogleDriveRootFolderId } from '@/lib/utils/globalSettings';

const fileSelect = {
  id: true,
  folder: true,
  fileName: true,
  extension: true,
  mimeType: true,
  sizeBytes: true,
  createdAt: true,
} as const;

async function viewSupplier(id: string) {
  const session = await auth();
  if (!session?.user) return { ok: false as const, response: errorResponse('Unauthorized', 401) };
  if (!canViewSuppliers(session.user)) return { ok: false as const, response: errorResponse('Forbidden', 403) };
  if (!session.user.activeCompanyId) return { ok: false as const, response: errorResponse('No active company selected', 400) };
  const supplier = await prisma.supplier.findFirst({
    where: { id, companyId: session.user.activeCompanyId },
    select: { id: true, companyId: true, name: true },
  });
  if (!supplier) return { ok: false as const, response: errorResponse('Supplier not found', 404) };
  return { ok: true as const, supplier };
}

async function editSupplier(id: string) {
  const session = await auth();
  if (!session?.user) return { ok: false as const, response: errorResponse('Unauthorized', 401) };
  if (!canEditSuppliers(session.user)) return { ok: false as const, response: errorResponse('Forbidden', 403) };
  if (!session.user.activeCompanyId) return { ok: false as const, response: errorResponse('No active company selected', 400) };
  const supplier = await prisma.supplier.findFirst({
    where: { id, companyId: session.user.activeCompanyId },
    select: { id: true, companyId: true, name: true },
  });
  if (!supplier) return { ok: false as const, response: errorResponse('Supplier not found', 404) };
  return { ok: true as const, supplier };
}

function emptyCounts(): Record<SupplierFolderKey, number> {
  return {
    trade_license: 0,
    trn: 0,
    contract: 0,
    quotation: 0,
    invoice: 0,
    other: 0,
  };
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await viewSupplier(id);
  if (!access.ok) return access.response;

  const requested = new URL(req.url).searchParams.get('folder');
  const folder = requested && requested.trim() ? requested.trim() : 'trade_license';
  if (!isSupplierFolder(folder)) return errorResponse('Unknown folder', 400);

  const [grouped, files] = await Promise.all([
    prisma.supplierFile.groupBy({
      by: ['folder'],
      where: { companyId: access.supplier.companyId, supplierId: access.supplier.id },
      _count: { _all: true },
    }),
    prisma.supplierFile.findMany({
      where: { companyId: access.supplier.companyId, supplierId: access.supplier.id, folder },
      select: fileSelect,
      orderBy: { createdAt: 'desc' },
    }),
  ]);

  const counts = emptyCounts();
  for (const row of grouped) {
    if (isSupplierFolder(row.folder)) counts[row.folder] = row._count._all;
  }
  return successResponse({ counts, files, folders: SUPPLIER_FOLDERS });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await editSupplier(id);
  if (!access.ok) return access.response;

  const formData = await req.formData();
  const folderValue = String(formData.get('folder') ?? '');
  if (!isSupplierFolder(folderValue)) return errorResponse('Unknown folder', 400);
  const files = formData.getAll('files').filter((entry): entry is File => entry instanceof File && entry.size > 0);
  const countError = supplierUploadCountError(files.length, EXTRA_FILE_MAX_COUNT);
  if (countError) return errorResponse(countError, 400);

  const folderId = await getEffectiveGoogleDriveRootFolderId();
  if (!folderId) return errorResponse('Google Drive folder not configured', 500);

  const created: Array<{ id: string; fileName: string }> = [];
  const errors: Array<{ fileName: string; message: string }> = [];
  const supplier = access.supplier;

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
          companyId: supplier.companyId,
          rootFolderId: folderId,
          folderPath: [
            { key: 'drive-folder:suppliers-root', name: 'Suppliers' },
            {
              key: `drive-folder:supplier:${supplier.id}`,
              name: buildSupplierDriveFolderName(supplier.name, supplier.id),
            },
            {
              key: `drive-folder:supplier:${supplier.id}:${folderValue}`,
              name: supplierFolderLabel(folderValue),
            },
          ],
        },
      );
      driveFileId = uploaded.id;
      const row = await prisma.supplierFile.create({
        data: {
          companyId: supplier.companyId,
          supplierId: supplier.id,
          folder: folderValue,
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
          await deleteFromDrive(driveFileId, supplier.companyId);
        } catch (cleanupError) {
          console.error('Failed to remove supplier file after save error:', cleanupError);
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
