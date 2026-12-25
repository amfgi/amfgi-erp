import type { Prisma } from '@prisma/client';
import { z } from 'zod';

import { auth } from '@/auth';
import { prisma } from '@/lib/db/prisma';
import { publishLiveUpdate } from '@/lib/live-updates/server';
import {
  materialAssetMimeType,
  materialDriveFileId,
  materialDriveFolderIds,
  withoutMaterialFile,
} from '@/lib/materials/materialFiles';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';
import { readCompanyGoogleDriveFolderRegistry } from '@/lib/utils/companyPrintTemplates';
import {
  deleteFromDrive,
  explainGoogleDriveError,
  getDriveFileParents,
  uploadToDrive,
} from '@/lib/utils/googleDrive';
import { getEffectiveGoogleDriveRootFolderId } from '@/lib/utils/globalSettings';

const IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'];
const FILE_MIMES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain',
  ...IMAGE_MIMES,
];

function sanitizeFileName(name: string, fallback: string) {
  const trimmed = name
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return trimmed || fallback;
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const isSA = session.user.isSuperAdmin ?? false;
  const perms = (session.user.permissions ?? []) as string[];
  if (!isSA && !perms.includes('material.create') && !perms.includes('material.edit')) {
    return errorResponse('Forbidden', 403);
  }

  try {
    const formData = await req.formData();
    const file = formData.get('file') as File | null;
    const materialName = String(formData.get('materialName') ?? '').trim();
    const materialId = String(formData.get('materialId') ?? '').trim();
    const assetType = String(formData.get('assetType') ?? 'document').trim().toLowerCase();

    if (!file) return errorResponse('File is required', 400);
    if (!materialName) return errorResponse('Material name is required', 400);
    if (file.size > 15 * 1024 * 1024) {
      return errorResponse('File size must not exceed 15 MB', 400);
    }

    const normalizedAssetType =
      assetType === 'feature-image' || assetType === 'photo-gallery' || assetType === 'document'
        ? assetType
        : 'document';
    const allowedMimes =
      normalizedAssetType === 'feature-image' || normalizedAssetType === 'photo-gallery'
        ? IMAGE_MIMES
        : FILE_MIMES;
    const mimeType = materialAssetMimeType(file.type, file.name);
    if (!allowedMimes.includes(mimeType)) {
      return errorResponse('File type is not allowed', 400);
    }

    const rootFolderId = await getEffectiveGoogleDriveRootFolderId();
    if (!rootFolderId) return errorResponse('Google Drive folder not configured', 500);

    const companyId = session.user.activeCompanyId;
    const ext = file.name.includes('.') ? file.name.slice(file.name.lastIndexOf('.')) : '';
    const baseName =
      normalizedAssetType === 'feature-image'
        ? `${materialName} feature image`
        : normalizedAssetType === 'photo-gallery'
          ? `${materialName} gallery`
          : `${materialName} document`;
    const uploadName = `${sanitizeFileName(baseName, 'Material asset')}${ext}`;

    const { viewerUrl } = await uploadToDrive(
      Buffer.from(await file.arrayBuffer()),
      uploadName,
      mimeType,
      {
        companyId,
        rootFolderId,
        folderPath: [
          { key: 'drive-folder:company:materials', name: 'Materials' },
          {
            key: materialId
              ? `drive-folder:company:material:${materialId}`
              : `drive-folder:company:material:${materialName.toLowerCase()}`,
            name: materialName,
          },
          ...(normalizedAssetType === 'document'
            ? [
                {
                  key: materialId
                    ? `drive-folder:company:material:${materialId}:documents`
                    : 'drive-folder:company:material:documents',
                  name: 'Documents',
                },
              ]
            : [
                {
                  key: materialId
                    ? `drive-folder:company:material:${materialId}:photos`
                    : 'drive-folder:company:material:photos',
                  name: 'Photos',
                },
              ]),
        ],
      },
    );

    return successResponse({
      url: viewerUrl,
      fileName: sanitizeFileName(file.name, uploadName),
      mimeType: mimeType,
      assetType: normalizedAssetType,
    });
  } catch (error: unknown) {
    const message = explainGoogleDriveError(error);
    return errorResponse(message, 500);
  }
}

const DeleteSchema = z.object({
  materialId: z.string().min(1),
  url: z.string().url(),
});

/** Takes a file off the material and deletes it from Drive. */
export async function DELETE(req: Request) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  const companyId = session.user.activeCompanyId;
  if (!companyId) return errorResponse('No active company selected', 400);
  const perms = (session.user.permissions ?? []) as string[];
  if (!session.user.isSuperAdmin && !perms.includes('material.edit')) return errorResponse('Forbidden', 403);

  const parsed = DeleteSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message ?? 'Validation error', 422);
  const { materialId, url } = parsed.data;

  const material = await prisma.material.findFirst({
    where: { id: materialId, companyId },
    select: { company: { select: { printTemplates: true } } },
  });
  if (!material) return errorResponse('Material not found', 404);

  const driveId = materialDriveFileId(url);
  if (driveId) {
    const usedElsewhere = await prisma.material.findFirst({
      where: {
        id: { not: materialId },
        OR: [
          { imageUrl: url },
          { photoGallery: { array_contains: [{ url }] } },
          { documentFiles: { array_contains: [{ url }] } },
        ],
      },
      select: { id: true },
    });
    if (!usedElsewhere) {
      try {
        // A link can be typed in by hand, so only a file in this material's own folders is deleted.
        const parents = await getDriveFileParents(driveId, companyId);
        const folders = materialDriveFolderIds(
          readCompanyGoogleDriveFolderRegistry(material.company.printTemplates),
          materialId,
        );
        if (parents?.some((parent) => folders.includes(parent))) {
          await deleteFromDrive(driveId, companyId, { missingOk: true });
        }
      } catch (error) {
        return errorResponse(explainGoogleDriveError(error), 500);
      }
    }
  }

  const removed = await prisma.$transaction(async (tx) => {
    const current = await tx.material.findUniqueOrThrow({
      where: { id: materialId },
      select: { imageUrl: true, photoGallery: true, documentFiles: true },
    });
    const photos = withoutMaterialFile(current.photoGallery, url);
    const documents = withoutMaterialFile(current.documentFiles, url);
    if (current.imageUrl !== url && !photos && !documents) return false;
    await tx.material.update({
      where: { id: materialId },
      data: {
        ...(current.imageUrl === url ? { imageUrl: null } : {}),
        ...(photos ? { photoGallery: photos as Prisma.InputJsonValue } : {}),
        ...(documents ? { documentFiles: documents as Prisma.InputJsonValue } : {}),
      },
    });
    return true;
  });
  if (removed) publishLiveUpdate({ companyId, channel: 'stock', entity: 'material', action: 'updated' });

  return successResponse({ deleted: true });
}
