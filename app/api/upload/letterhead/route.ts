import { auth } from '@/auth';
import { canAccessSettingsPrintFormat } from '@/lib/auth/settingsAccess';
import { prisma } from '@/lib/db/prisma';
import { successResponse, errorResponse } from '@/lib/utils/apiResponse';
import {
  LETTERHEAD_MAX_BYTES,
  LETTERHEAD_MIME_EXTENSIONS,
  readCompanyLetterhead,
  writeCompanyLetterhead,
  type CompanyLetterhead,
} from '@/lib/utils/companyLetterhead';
import { uploadToDrive, deleteFromDrive } from '@/lib/utils/googleDrive';
import { getEffectiveGoogleDriveRootFolderId } from '@/lib/utils/globalSettings';
import { Prisma } from '@prisma/client';

async function requireLetterheadAccess(companyId: string | null) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);

  const isSA = session.user.isSuperAdmin ?? false;
  const canManage = canAccessSettingsPrintFormat({
    isSuperAdmin: isSA,
    permissions: (session.user.permissions ?? []) as string[],
  });

  if (!canManage) return errorResponse('Forbidden', 403);
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);
  if (!companyId) return errorResponse('Company ID is required', 400);

  // Non-SA can only update their own company
  if (!isSA && companyId !== session.user.activeCompanyId) {
    return errorResponse('Forbidden', 403);
  }
  return null;
}

/** Saves the letterhead on the company and returns the one it replaced. */
async function saveLetterhead(companyId: string, letterhead: CompanyLetterhead | null) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId} FOR UPDATE`;
    const company = await tx.company.findUniqueOrThrow({
      where: { id: companyId },
      select: { operationalSettings: true },
    });
    await tx.company.update({
      where: { id: companyId },
      data: {
        operationalSettings: writeCompanyLetterhead(
          company.operationalSettings,
          letterhead,
        ) as Prisma.InputJsonValue,
      },
    });
    return readCompanyLetterhead(company.operationalSettings);
  });
}

async function deleteQuietly(driveFileId: string, companyId: string) {
  try {
    await deleteFromDrive(driveFileId, companyId);
  } catch (err) {
    // The company no longer uses this file, so a leftover copy in Drive is harmless
    console.error('Failed to delete letterhead from Drive:', err);
  }
}

export async function POST(req: Request) {
  try {
    const formData = await req.formData();
    const file = formData.get('file');
    const companyId = formData.get('companyId') as string | null;

    const denied = await requireLetterheadAccess(companyId);
    if (denied) return denied;
    if (!companyId) return errorResponse('Company ID is required', 400);
    if (!(file instanceof File)) return errorResponse('File is required', 400);

    const extension = LETTERHEAD_MIME_EXTENSIONS[file.type];
    if (!extension) return errorResponse('Only JPEG, PNG, or WebP images are allowed', 400);
    if (file.size > LETTERHEAD_MAX_BYTES) return errorResponse('File size must not exceed 5 MB', 400);

    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
    if (!company) return errorResponse('Company not found', 404);

    const folderId = await getEffectiveGoogleDriveRootFolderId();
    if (!folderId) return errorResponse('Google Drive folder not configured', 500);

    const uploaded = await uploadToDrive(
      Buffer.from(await file.arrayBuffer()),
      `letterhead-${companyId}-${Date.now()}.${extension}`,
      file.type,
      {
        companyId,
        rootFolderId: folderId,
        folderPath: [
          { key: 'drive-folder:company-root', name: 'Company' },
          { key: 'drive-folder:company:letterhead', name: 'Letterhead' },
        ],
      },
    );

    const letterhead: CompanyLetterhead = {
      driveFileId: uploaded.id,
      fileName: file.name,
      mimeType: file.type,
      uploadedAt: new Date().toISOString(),
    };

    // The old file goes only after the new one is saved, so a failed upload keeps the old letterhead
    let previous: CompanyLetterhead | null;
    try {
      previous = await saveLetterhead(companyId, letterhead);
    } catch (err) {
      await deleteQuietly(uploaded.id, companyId);
      throw err;
    }
    if (previous) await deleteQuietly(previous.driveFileId, companyId);

    return successResponse({ letterhead });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Upload failed';
    console.error('Letterhead upload error:', err);
    return errorResponse(message, 500);
  }
}

export async function DELETE(req: Request) {
  try {
    const companyId = new URL(req.url).searchParams.get('companyId');
    const denied = await requireLetterheadAccess(companyId);
    if (denied) return denied;
    if (!companyId) return errorResponse('Company ID is required', 400);

    const previous = await saveLetterhead(companyId, null);
    if (previous) await deleteQuietly(previous.driveFileId, companyId);

    return successResponse({ letterhead: null });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Could not remove the letterhead';
    console.error('Letterhead remove error:', err);
    return errorResponse(message, 500);
  }
}
