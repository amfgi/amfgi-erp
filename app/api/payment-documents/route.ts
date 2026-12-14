import { accountingErrorResponse, requireAccountingCompany } from '@/lib/accounting/http';
import {
  listPaymentDocuments,
  paymentDocumentKind,
  uploadPaymentDocuments,
} from '@/lib/accounting/paymentDocuments';
import { AccountingError } from '@/lib/accounting/service';
import { prisma } from '@/lib/db/prisma';
import { requireSalesSession, salesErrorResponse } from '@/lib/sales/http';
import { SalesError } from '@/lib/sales/service';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';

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

export async function GET(req: Request) {
  try {
    const target = readTarget(new URL(req.url));
    if (!target) return errorResponse('Choose a document.', 400);
    const ctx = await companyFor(target.kind, false);
    if ('error' in ctx) return ctx.error;
    const files = await listPaymentDocuments(prisma, ctx.companyId, target.kind, target.targetKey);
    return successResponse({ files });
  } catch (error) {
    if (error instanceof SalesError) return salesErrorResponse(error);
    return accountingErrorResponse(error);
  }
}

export async function POST(req: Request) {
  try {
    const formData = await req.formData();
    const kind = paymentDocumentKind(typeof formData.get('kind') === 'string' ? String(formData.get('kind')) : '');
    const targetKey = typeof formData.get('target') === 'string' ? String(formData.get('target')).trim() : '';
    if (!kind || !targetKey) return errorResponse('Choose a document.', 400);
    const ctx = await companyFor(kind, true);
    if ('error' in ctx) return ctx.error;
    const files = formData.getAll('files').filter((entry): entry is File => entry instanceof File && entry.size > 0);
    const result = await uploadPaymentDocuments({ companyId: ctx.companyId, kind, targetKey, files });
    return successResponse(result);
  } catch (error) {
    if (error instanceof SalesError || error instanceof AccountingError) {
      return error instanceof SalesError ? salesErrorResponse(error) : accountingErrorResponse(error);
    }
    return accountingErrorResponse(error);
  }
}
