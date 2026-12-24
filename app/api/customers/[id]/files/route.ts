import { randomUUID } from 'crypto';

import { auth } from '@/auth';
import { canEditCustomers, canViewCustomers } from '@/lib/auth/customerAccess';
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
  CUSTOMER_FOLDERS,
  isCustomerFolder,
  customerFolderLabel,
  customerUploadCountError,
  type CustomerFolderKey,
} from '@/lib/customers/customerFolders';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';
import { buildCustomerDriveFolderName, deleteFromDrive, uploadToDrive } from '@/lib/utils/googleDrive';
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

async function viewCustomer(id: string) {
  const session = await auth();
  if (!session?.user) return { ok: false as const, response: errorResponse('Unauthorized', 401) };
  if (!canViewCustomers(session.user)) return { ok: false as const, response: errorResponse('Forbidden', 403) };
  if (!session.user.activeCompanyId) return { ok: false as const, response: errorResponse('No active company selected', 400) };
  const customer = await prisma.customer.findFirst({
    where: { id, companyId: session.user.activeCompanyId },
    select: { id: true, companyId: true, name: true },
  });
  if (!customer) return { ok: false as const, response: errorResponse('Customer not found', 404) };
  return { ok: true as const, customer };
}

async function editCustomer(id: string) {
  const session = await auth();
  if (!session?.user) return { ok: false as const, response: errorResponse('Unauthorized', 401) };
  if (!canEditCustomers(session.user)) return { ok: false as const, response: errorResponse('Forbidden', 403) };
  if (!session.user.activeCompanyId) return { ok: false as const, response: errorResponse('No active company selected', 400) };
  const customer = await prisma.customer.findFirst({
    where: { id, companyId: session.user.activeCompanyId },
    select: { id: true, companyId: true, name: true },
  });
  if (!customer) return { ok: false as const, response: errorResponse('Customer not found', 404) };
  return { ok: true as const, customer };
}

function emptyCounts(): Record<CustomerFolderKey, number> {
  return {
    trade_license: 0,
    trn: 0,
    contract: 0,
    lpo: 0,
    invoice: 0,
    other: 0,
  };
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await viewCustomer(id);
  if (!access.ok) return access.response;

  const requested = new URL(req.url).searchParams.get('folder');
  const folder = requested && requested.trim() ? requested.trim() : 'trade_license';
  if (!isCustomerFolder(folder)) return errorResponse('Unknown folder', 400);

  const [grouped, files] = await Promise.all([
    prisma.customerFile.groupBy({
      by: ['folder'],
      where: { companyId: access.customer.companyId, customerId: access.customer.id },
      _count: { _all: true },
    }),
    prisma.customerFile.findMany({
      where: { companyId: access.customer.companyId, customerId: access.customer.id, folder },
      select: fileSelect,
      orderBy: { createdAt: 'desc' },
    }),
  ]);

  const counts = emptyCounts();
  for (const row of grouped) {
    if (isCustomerFolder(row.folder)) counts[row.folder] = row._count._all;
  }
  return successResponse({ counts, files, folders: CUSTOMER_FOLDERS });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await editCustomer(id);
  if (!access.ok) return access.response;

  const formData = await req.formData();
  const folderValue = String(formData.get('folder') ?? '');
  if (!isCustomerFolder(folderValue)) return errorResponse('Unknown folder', 400);
  const files = formData.getAll('files').filter((entry): entry is File => entry instanceof File && entry.size > 0);
  const countError = customerUploadCountError(files.length, EXTRA_FILE_MAX_COUNT);
  if (countError) return errorResponse(countError, 400);

  const folderId = await getEffectiveGoogleDriveRootFolderId();
  if (!folderId) return errorResponse('Google Drive folder not configured', 500);

  const created: Array<{ id: string; fileName: string }> = [];
  const errors: Array<{ fileName: string; message: string }> = [];
  const customer = access.customer;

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
          companyId: customer.companyId,
          rootFolderId: folderId,
          folderPath: [
            // The same customer folder that signed delivery notes are filed under.
            { key: 'drive-folder:customer-root', name: 'Customer' },
            {
              key: `drive-folder:customer:${customer.id}`,
              name: buildCustomerDriveFolderName(customer.name, customer.id),
            },
            {
              key: `drive-folder:customer:${customer.id}:${folderValue}`,
              name: customerFolderLabel(folderValue),
            },
          ],
        },
      );
      driveFileId = uploaded.id;
      const row = await prisma.customerFile.create({
        data: {
          companyId: customer.companyId,
          customerId: customer.id,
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
          await deleteFromDrive(driveFileId, customer.companyId);
        } catch (cleanupError) {
          console.error('Failed to remove customer file after save error:', cleanupError);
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
