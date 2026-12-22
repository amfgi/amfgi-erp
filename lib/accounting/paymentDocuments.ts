import { randomUUID } from 'crypto';

import type { Prisma, PrismaClient } from '@prisma/client';

import { AccountingError } from '@/lib/accounting/service';
import { prisma } from '@/lib/db/prisma';
import {
  EXTRA_FILE_MAX_BYTES,
  EXTRA_FILE_MAX_COUNT,
  extraFileBaseName,
  extraFileExtension,
  extraFileStorageName,
  isAllowedExtraFile,
} from '@/lib/hr/employeeExtraFiles';
import { SalesError } from '@/lib/sales/service';
import { deleteFromDrive, uploadToDrive } from '@/lib/utils/googleDrive';
import { driveFileIdToOpenUrl } from '@/lib/utils/googleDriveUrl';
import { getEffectiveGoogleDriveRootFolderId } from '@/lib/utils/globalSettings';

type Reader = Prisma.TransactionClient | PrismaClient;

export type PaymentDocumentKind = 'INVOICE' | 'BILL';

export const paymentDocumentSelect = {
  id: true,
  fileName: true,
  extension: true,
  mimeType: true,
  sizeBytes: true,
  mediaUrl: true,
  createdAt: true,
} as const;

export function paymentDocumentKind(value: string | null | undefined): PaymentDocumentKind | null {
  if (value === 'INVOICE' || value === 'BILL') return value;
  return null;
}

export async function assertPaymentDocumentTarget(
  db: Reader,
  companyId: string,
  kind: PaymentDocumentKind,
  targetKey: string,
): Promise<{ folderName: string; uploadProblem?: string }> {
  const key = targetKey.trim();
  if (!key) throw new AccountingError('Choose a document.', 400);
  if (kind === 'INVOICE') {
    const invoice = await db.salesInvoice.findFirst({
      where: { id: key, companyId },
      select: { invoiceNumber: true, kind: true, status: true },
    });
    if (!invoice) throw new SalesError('Invoice not found.', 404);
    // A proforma takes files once saved. An invoice draft has no number yet, so it takes files once posted.
    if (invoice.kind === 'PROFORMA') return { folderName: `Proforma ${invoice.invoiceNumber}` };
    if (invoice.status === 'DRAFT') return { folderName: 'Invoice draft', uploadProblem: 'Post the invoice first, then add files to it.' };
    return { folderName: `Invoice ${invoice.invoiceNumber}` };
  }
  const batch = await db.stockBatch.findFirst({
    where: { companyId, receiptNumber: key },
    select: { id: true },
  });
  if (!batch) throw new AccountingError('Receipt not found.', 404);
  return { folderName: `Bill ${key}` };
}

export function paymentDocumentFolderPath(kind: PaymentDocumentKind, targetKey: string, folderName: string) {
  // Proforma and invoice files (signed copies, acknowledgments) go under Sales documents, one folder per document.
  if (kind === 'INVOICE') {
    return [
      { key: 'drive-folder:sales-documents', name: 'Sales documents' },
      { key: `drive-folder:sales-doc:${targetKey}`, name: folderName },
    ];
  }
  return [
    { key: 'drive-folder:payment-documents', name: 'Payment documents' },
    { key: `drive-folder:payment-doc:${kind}:${targetKey}`, name: folderName },
  ];
}

export async function listPaymentDocuments(
  db: Reader,
  companyId: string,
  kind: PaymentDocumentKind,
  targetKey: string,
) {
  await assertPaymentDocumentTarget(db, companyId, kind, targetKey);
  return db.paymentDocument.findMany({
    where: { companyId, kind, targetKey },
    select: paymentDocumentSelect,
    orderBy: { createdAt: 'desc' },
  });
}

export async function findPaymentDocument(
  db: Reader,
  companyId: string,
  kind: PaymentDocumentKind,
  targetKey: string,
  fileId: string,
) {
  return db.paymentDocument.findFirst({
    where: { id: fileId, companyId, kind, targetKey },
  });
}

export async function uploadPaymentDocuments(input: {
  companyId: string;
  kind: PaymentDocumentKind;
  targetKey: string;
  files: File[];
}) {
  const targetKey = input.targetKey.trim();
  const target = await assertPaymentDocumentTarget(prisma, input.companyId, input.kind, targetKey);
  if (target.uploadProblem) throw new SalesError(target.uploadProblem);
  if (input.files.length === 0) throw new AccountingError('Choose at least one file', 400);
  if (input.files.length > EXTRA_FILE_MAX_COUNT) {
    throw new AccountingError(`Upload at most ${EXTRA_FILE_MAX_COUNT} files at once`, 400);
  }
  const folderId = await getEffectiveGoogleDriveRootFolderId();
  if (!folderId) throw new AccountingError('Google Drive folder not configured', 500);

  const folderPath = paymentDocumentFolderPath(input.kind, targetKey, target.folderName);
  const created: Array<{ id: string; fileName: string }> = [];
  const errors: Array<{ fileName: string; message: string }> = [];

  for (const file of input.files) {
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
      const uploaded = await uploadToDrive(Buffer.from(await file.arrayBuffer()), storageName, file.type || 'application/octet-stream', {
        companyId: input.companyId,
        rootFolderId: folderId,
        folderPath,
      });
      driveFileId = uploaded.id;
      const row = await prisma.paymentDocument.create({
        data: {
          companyId: input.companyId,
          kind: input.kind,
          targetKey,
          fileName,
          extension,
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          mediaUrl: driveFileIdToOpenUrl(uploaded.id) ?? '',
          driveFileId: uploaded.id,
        },
        select: { id: true, fileName: true },
      });
      created.push(row);
    } catch (error) {
      if (driveFileId) {
        try {
          await deleteFromDrive(driveFileId, input.companyId);
        } catch (cleanupError) {
          console.error('Failed to remove payment document after save error:', cleanupError);
        }
      }
      errors.push({
        fileName,
        message: error instanceof Error ? error.message : 'Upload failed',
      });
    }
  }

  if (created.length === 0) {
    throw new AccountingError(errors[0]?.message ?? 'Upload failed', 400);
  }
  return { created, errors };
}

export async function purgePaymentDocuments(
  companyId: string,
  kind: PaymentDocumentKind,
  targetKey: string,
) {
  const rows = await prisma.paymentDocument.findMany({
    where: { companyId, kind, targetKey },
    select: { id: true, driveFileId: true },
  });
  for (const row of rows) {
    await deleteFromDrive(row.driveFileId, companyId, { missingOk: true });
  }
  if (rows.length > 0) {
    await prisma.paymentDocument.deleteMany({ where: { companyId, kind, targetKey } });
  }
}
