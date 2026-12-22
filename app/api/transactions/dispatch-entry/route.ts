import { auth } from '@/auth';
import { prisma } from '@/lib/db/prisma';
import { notInvoiceStock } from '@/lib/sales/invoiceStock';
import { successResponse, errorResponse } from '@/lib/utils/apiResponse';

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!session.user.isSuperAdmin && !session.user.permissions.includes('transaction.stock_out')) {
    return errorResponse('Forbidden', 403);
  }

  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const { searchParams } = new URL(req.url);
  const jobId = searchParams.get('jobId');
  const dateStr = searchParams.get('date');

  if (!jobId || !dateStr) {
    return errorResponse('jobId and date are required', 400);
  }

  try {
    const companyId = session.user.activeCompanyId;

    // Parse date to day boundaries
    const date = new Date(dateStr);
    const startOfDay = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0);
    const endOfDay = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59);

    // Worksheet edits are plain dispatches only. Delivery-note stock-outs stay on the
    // note so a same-day worksheet save cannot post that quantity a second time.
    const transactions = await prisma.transaction.findMany({
      where: {
        companyId,
        type: 'STOCK_OUT',
        ...notInvoiceStock,
        jobId,
        isDeliveryNote: false,
        deliveryNoteId: null,
        date: {
          gte: startOfDay,
          lte: endOfDay,
        },
      },
      select: {
        id: true,
        materialId: true,
        warehouseId: true,
        createdAt: true,
        warehouse: {
          select: {
            id: true,
            name: true,
          },
        },
        quantity: true,
        notes: true,
        material: {
          select: {
            name: true,
            unit: true,
          },
        },
      },
    });

    if (transactions.length === 0) {
      return successResponse({
        exists: false,
        lines: [],
        transactionIds: [],
        notes: '',
      });
    }

    // Enrich with return quantities
    const lines = await Promise.all(
      transactions.map(async (txn) => {
        // Find linked RETURN transaction if any
        const returnTxn = await prisma.transaction.findFirst({
          where: {
            companyId,
            type: 'RETURN',
            parentTransactionId: txn.id,
          },
          select: {
            quantity: true,
          },
        });

        return {
          transactionId: txn.id,
          materialId: txn.materialId,
          materialName: txn.material?.name ?? 'Unknown',
          unit: txn.material?.unit ?? '',
          warehouseId: txn.warehouseId ?? txn.warehouse?.id ?? null,
          warehouseName: txn.warehouse?.name ?? null,
          quantity: txn.quantity,
          returnQty: returnTxn?.quantity ?? 0,
          createdAt: txn.createdAt,
        };
      })
    );

    lines.sort((a, b) => {
      const createdAtDiff = new Date(String(a.createdAt)).getTime() - new Date(String(b.createdAt)).getTime();
      if (createdAtDiff !== 0) return createdAtDiff;
      if (a.materialId !== b.materialId) return String(a.materialId).localeCompare(String(b.materialId));
      return String(a.warehouseId ?? '').localeCompare(String(b.warehouseId ?? ''));
    });

    // Extract notes from the first transaction
    const notes = transactions[0]?.notes ?? '';

    return successResponse({
      exists: true,
      lines,
      transactionIds: transactions.map((t) => t.id),
      notes,
    });
  } catch (err) {
    console.error('Dispatch entry error:', err);
    return errorResponse('Failed to fetch dispatch entry', 500);
  }
}
