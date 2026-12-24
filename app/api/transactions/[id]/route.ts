import { auth } from '@/auth';
import { prisma } from '@/lib/db/prisma';
import { assertNotInvoiceStock, INVOICE_STOCK_LOCKED } from '@/lib/sales/invoiceStock';
import { serializeJobWithContacts } from '@/lib/jobs/jobContacts';
import { jobForPrintSelect } from '@/lib/jobs/jobPrintSelect';
import { successResponse, errorResponse } from '@/lib/utils/apiResponse';
import { reverseAndDeleteStockTransaction } from '@/lib/stock/reverseAndDeleteTransaction';
import { publishLiveUpdate } from '@/lib/live-updates/server';

/** One side of a transfer alone would leave the two warehouses out of step. */
const TRANSFER_LINE_LOCKED = 'This entry belongs to a warehouse transfer. Delete the whole transfer from Stock > Warehouse transfers.';

function isReconcileTransaction(notes?: string | null) {
  const value = (notes ?? '').trim().toLowerCase();
  return value.startsWith('non-stock reconcile');
}

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);

  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const { id } = await params;
  const companyId = session.user.activeCompanyId;

  try {
    const txn = await prisma.transaction.findUnique({
      where: { id },
      include: {
        material: { select: { id: true, name: true, unit: true, currentStock: true, unitCost: true } },
        warehouse: {
          select: {
            id: true,
            name: true,
          },
        },
        job: { select: jobForPrintSelect },
        batchesUsed: true,
        deliveryNote: {
          select: {
            id: true,
            number: true,
            contactPerson: true,
            customItemsJson: true,
            deliveryType: true,
            supplier: {
              select: {
                name: true,
                contactPerson: true,
                email: true,
                phone: true,
                address: true,
                trnNumber: true,
              },
            },
          },
        },
        performedByUser: {
          select: {
            id: true,
            name: true,
            email: true,
            image: true,
            signatureUrl: true,
          },
        },
      },
    });

    if (!txn) {
      return errorResponse('Transaction not found', 404);
    }

    if (txn.companyId !== companyId) {
      return errorResponse('Unauthorized', 403);
    }

    if (!session.user.isSuperAdmin) {
      const hasDispatch = session.user.permissions.includes('transaction.stock_out');
      const hasReconcile = session.user.permissions.includes('transaction.reconcile');
      const isReconcile = isReconcileTransaction(txn.notes);
      if ((isReconcile && !hasReconcile) || (!isReconcile && !hasDispatch)) {
        return errorResponse('Forbidden', 403);
      }
    }

    return successResponse({
      ...txn,
      job: txn.job ? serializeJobWithContacts(txn.job) : null,
      performedByUser: txn.performedByUser ?? null,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to fetch transaction';
    return errorResponse(message, 500);
  }
}

export async function DELETE(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);

  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const { id } = await params;
  const companyId = session.user.activeCompanyId;

  try {
    const result = await prisma.$transaction(async (tx) => {
      // Get the transaction
      const txn = await tx.transaction.findUnique({
        where: { id },
        include: {
          batchesUsed: true,
        },
      });

      if (!txn) {
        throw new Error('Transaction not found');
      }

      if (txn.companyId !== companyId) {
        throw new Error('Unauthorized');
      }

      if (txn.warehouseTransferId) {
        throw new Error(TRANSFER_LINE_LOCKED);
      }

      if (!session.user.isSuperAdmin) {
        const hasDispatch = session.user.permissions.includes('transaction.stock_out');
        const hasReconcile = session.user.permissions.includes('transaction.reconcile');
        const isReconcile = isReconcileTransaction(txn.notes);
        if ((isReconcile && !hasReconcile) || (!isReconcile && !hasDispatch)) {
          throw new Error('Unauthorized');
        }
      }

      await assertNotInvoiceStock(tx, companyId, [txn.id]);

      // Reverses stock and deletes linked RETURN children before the parent STOCK_OUT
      // (Transaction.parent is onDelete: Restrict, so children must go first).
      await reverseAndDeleteStockTransaction(tx, {
        companyId,
        transactionId: txn.id,
        sessionUser: session.user,
      });

      return { deleted: true };
    });

    publishLiveUpdate({
      companyId,
      channel: 'stock',
      entity: 'transaction',
      action: 'deleted',
    });

    return successResponse(result);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to delete transaction';
    const status = message === 'Unauthorized' ? 403 : message === 'Transaction not found' ? 404 : message === INVOICE_STOCK_LOCKED || message === TRANSFER_LINE_LOCKED ? 409 : 500;
    return errorResponse(message, status);
  }
}
