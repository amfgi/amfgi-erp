import { NextResponse } from 'next/server';

import { accountingErrorResponse, requireAccountingCompany } from '@/lib/accounting/http';
import { findPaymentDocument, paymentDocumentKind } from '@/lib/accounting/paymentDocuments';
import { prisma } from '@/lib/db/prisma';
import { requireSalesSession, salesErrorResponse } from '@/lib/sales/http';
import { SalesError } from '@/lib/sales/service';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';
import { deleteFromDrive, downloadDriveFile } from '@/lib/utils/googleDrive';

function contentDisposition(fileName: string) {
  const fallback = fileName.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

async function companyFor(kind: 'INVOICE' | 'BILL', write: boolean) {
  if (kind === 'BILL') {
    const ctx = await requireAccountingCompany();
    if ('error' in ctx) return ctx;
    return { companyId: ctx.companyId };
  }
  const session = await requireSalesSession();
  const allowed = write ? session.access.purchaseOrdersManage : session.access.purchaseOrdersView;
  if (!allowed) throw new SalesError('Forbidden', 403);
  return { companyId: session.companyId };
}

function readTarget(url: URL) {
  const kind = paymentDocumentKind(url.searchParams.get('kind'));
  const targetKey = url.searchParams.get('target')?.trim() ?? '';
  if (!kind || !targetKey) return null;
  return { kind, targetKey };
}

export async function GET(req: Request, { params }: { params: Promise<{ fileId: string }> }) {
  try {
    const target = readTarget(new URL(req.url));
    if (!target) return errorResponse('Choose a document.', 400);
    const ctx = await companyFor(target.kind, false);
    if ('error' in ctx) return ctx.error;
    const { fileId } = await params;
    const file = await findPaymentDocument(prisma, ctx.companyId, target.kind, target.targetKey, fileId);
    if (!file) return errorResponse('File not found', 404);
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
    if (error instanceof SalesError) return salesErrorResponse(error);
    return accountingErrorResponse(error);
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ fileId: string }> }) {
  try {
    const target = readTarget(new URL(req.url));
    if (!target) return errorResponse('Choose a document.', 400);
    const ctx = await companyFor(target.kind, true);
    if ('error' in ctx) return ctx.error;
    const { fileId } = await params;
    const file = await findPaymentDocument(prisma, ctx.companyId, target.kind, target.targetKey, fileId);
    if (!file) return errorResponse('File not found', 404);
    try {
      await deleteFromDrive(file.driveFileId, file.companyId);
    } catch (error) {
      console.error('Failed to delete payment document from Drive:', error);
      return errorResponse(error instanceof Error ? error.message : 'Could not delete the file', 502);
    }
    await prisma.paymentDocument.delete({ where: { id: file.id } });
    return successResponse({ id: file.id });
  } catch (error) {
    if (error instanceof SalesError) return salesErrorResponse(error);
    return accountingErrorResponse(error);
  }
}
