import { NextResponse } from 'next/server';

import { auth } from '@/auth';
import { canEditSuppliers, canViewSuppliers } from '@/lib/auth/supplierAccess';
import { prisma } from '@/lib/db/prisma';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';
import { deleteFromDrive, downloadDriveFile } from '@/lib/utils/googleDrive';

function contentDisposition(fileName: string) {
  const fallback = fileName.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

async function findFile(supplierId: string, fileId: string, companyId: string) {
  return prisma.supplierFile.findFirst({
    where: { id: fileId, supplierId, companyId },
  });
}

export async function GET(_: Request, { params }: { params: Promise<{ id: string; fileId: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!canViewSuppliers(session.user)) return errorResponse('Forbidden', 403);
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);
  const { id, fileId } = await params;
  const file = await findFile(id, fileId, session.user.activeCompanyId);
  if (!file) return errorResponse('File not found', 404);

  try {
    const bytes = await downloadDriveFile(file.companyId, file.driveFileId);
    const body = new Uint8Array(bytes);
    return new NextResponse(body, {
      headers: {
        'Content-Type': file.mimeType || 'application/octet-stream',
        'Content-Disposition': contentDisposition(file.fileName),
        'Content-Length': String(body.byteLength),
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not download the file';
    return errorResponse(message, 500);
  }
}

export async function DELETE(_: Request, { params }: { params: Promise<{ id: string; fileId: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!canEditSuppliers(session.user)) return errorResponse('Forbidden', 403);
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);
  const { id, fileId } = await params;
  const file = await findFile(id, fileId, session.user.activeCompanyId);
  if (!file) return errorResponse('File not found', 404);

  try {
    await deleteFromDrive(file.driveFileId, file.companyId, { missingOk: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not delete the file';
    return errorResponse(message, 500);
  }
  await prisma.supplierFile.delete({ where: { id: file.id } });
  return successResponse({ deleted: true });
}
