import { auth } from '@/auth';
import { ensureAccountingDefaults } from '@/lib/accounting/defaults';
import {
  canDeleteSuppliers,
  canEditSuppliers,
  canViewSuppliers,
} from '@/lib/auth/supplierAccess';
import { prisma } from '@/lib/db/prisma';
import { publishLiveUpdate } from '@/lib/live-updates/server';
import { loadSupplierDeleteDecision } from '@/lib/suppliers/loadSupplierDeleteDecision';
import { deleteFromDrive } from '@/lib/utils/googleDrive';
import { successResponse, errorResponse } from '@/lib/utils/apiResponse';
import { applyPartialPartyFieldsToUpdate, partyListPartyFieldsSchema } from '@/lib/partyListRecordPayload';
import { serializeSupplierWithContacts, syncSupplierContacts } from '@/lib/partyContacts';
import {
  PayableError,
  assignSupplierPayable,
  emptyPayableLink,
  payableLinksForSuppliers,
  type PayableChoice,
} from '@/lib/suppliers/supplierPayable';
import { z } from 'zod';

const payableLedgerSchema = z.union([
  z.object({ mode: z.literal('own') }),
  z.object({ mode: z.literal('existing'), accountId: z.string() }),
]);

const UpdateSupplierSchema = z
  .object({
    name: z.string().min(1).max(100).optional(),
    contactPerson: z.string().max(100).optional(),
    email: z.union([z.string().email(), z.literal('')]).optional(),
    phone: z.string().max(50).optional(),
    address: z.string().max(500).optional(),
    city: z.string().max(100).optional(),
    country: z.string().max(100).optional(),
    isActive: z.boolean().optional(),
    payableLedger: payableLedgerSchema.optional(),
  })
  .merge(partyListPartyFieldsSchema.partial());

async function presentSupplier(companyId: string, supplier: Parameters<typeof serializeSupplierWithContacts>[0]) {
  const links = await payableLinksForSuppliers(prisma, companyId, [supplier]);
  return {
    ...serializeSupplierWithContacts(supplier),
    payableLedger: links.get(supplier.id) ?? emptyPayableLink(),
  };
}

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!canViewSuppliers(session.user)) {
    return errorResponse('Forbidden', 403);
  }

  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);
  const companyId = session.user.activeCompanyId;

  try {
    const { id } = await params;
    const supplier = await prisma.supplier.findFirst({
      where: {
        id,
        companyId,
      },
      include: {
        contacts: {
          orderBy: { sortOrder: 'asc' },
        },
      },
    });
    if (!supplier) return errorResponse('Supplier not found', 404);

    return successResponse(await presentSupplier(companyId, supplier));
  } catch (err) {
    return errorResponse('Failed to fetch supplier', 500);
  }
}

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!canEditSuppliers(session.user)) {
    return errorResponse('Forbidden', 403);
  }

  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);
  const companyId = session.user.activeCompanyId;

  try {
    const { id } = await params;
    const existing = await prisma.supplier.findFirst({
      where: { id, companyId },
    });
    if (!existing) return errorResponse('Supplier not found', 404);

    const body = (await req.json()) as Record<string, unknown>;
    const parsed = UpdateSupplierSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse(parsed.error.issues[0]?.message ?? 'Validation error', 422);
    }

    const updateData: Record<string, unknown> = {};
    const d = parsed.data;
    if (d.name !== undefined) updateData.name = d.name;
    if (d.contactPerson !== undefined) updateData.contactPerson = d.contactPerson?.trim() || null;
    if (d.email !== undefined) updateData.email = d.email?.trim() ? d.email.trim() : null;
    if (d.phone !== undefined) updateData.phone = d.phone?.trim() || null;
    if (d.address !== undefined) updateData.address = d.address?.trim() || null;
    if (d.city !== undefined) updateData.city = d.city?.trim() || null;
    if (d.country !== undefined) updateData.country = d.country?.trim() || null;
    if (d.isActive !== undefined) updateData.isActive = d.isActive;
    applyPartialPartyFieldsToUpdate(d, body, updateData);

    const supplier = await prisma.$transaction(async (tx) => {
      if (d.payableLedger) await ensureAccountingDefaults(tx, companyId);
      const updated = await tx.supplier.update({
        where: { id },
        data: updateData,
      });
      if (Object.prototype.hasOwnProperty.call(body, 'contacts')) {
        await syncSupplierContacts(tx, {
          companyId,
          supplierId: updated.id,
          contacts: d.contacts,
        });
      }
      if (d.payableLedger) {
        await assignSupplierPayable(tx, companyId, updated.id, d.payableLedger satisfies PayableChoice);
      }
      return tx.supplier.findUniqueOrThrow({
        where: { id: updated.id },
        include: {
          contacts: {
            orderBy: { sortOrder: 'asc' },
          },
        },
      });
    });
    if (!supplier) return errorResponse('Supplier not found', 404);

    publishLiveUpdate({
      companyId,
      channel: 'suppliers',
      entity: 'supplier',
      action: 'updated',
    });
    return successResponse(await presentSupplier(companyId, supplier));
  } catch (err: unknown) {
    if (err instanceof PayableError) return errorResponse(err.message, 422);
    const errorMsg = err instanceof Error ? err.message : 'Failed to update supplier';
    if (errorMsg.includes('not found')) {
      return errorResponse('Supplier not found', 404);
    }
    if (errorMsg.includes('Unique constraint failed')) {
      return errorResponse('Supplier name already exists for this company', 409);
    }
    return errorResponse(errorMsg, 500);
  }
}

export async function DELETE(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!canDeleteSuppliers(session.user)) {
    return errorResponse('Forbidden', 403);
  }

  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  try {
    const { id } = await params;
    const companyId = session.user.activeCompanyId;

    const supplier = await prisma.supplier.findFirst({
      where: { id, companyId },
    });
    if (!supplier) return errorResponse('Supplier not found', 404);

    if (supplier.source === 'PARTY_API_SYNC') {
      return errorResponse(
        'Suppliers synced from the party lists API cannot be removed from here. Deactivate the record instead.',
        403
      );
    }

    const decision = await loadSupplierDeleteDecision(prisma, {
      companyId,
      supplierId: supplier.id,
      supplierName: supplier.name,
      source: supplier.source,
    });

    if (!decision.canHardDelete) {
      await prisma.supplier.update({
        where: { id },
        data: { isActive: false },
      });
      publishLiveUpdate({
        companyId,
        channel: 'suppliers',
        entity: 'supplier',
        action: 'updated',
      });
      return successResponse({
        deleted: true,
        permanent: false,
        message: decision.message,
      });
    }

    const driveFiles = await prisma.supplierFile.findMany({
      where: { companyId, supplierId: id },
      select: { driveFileId: true },
    });
    await prisma.supplier.delete({ where: { id } });
    for (const file of driveFiles) {
      try {
        await deleteFromDrive(file.driveFileId, companyId, { missingOk: true });
      } catch (error) {
        console.error('Failed to remove supplier file from Drive after delete', error);
      }
    }
    publishLiveUpdate({
      companyId,
      channel: 'suppliers',
      entity: 'supplier',
      action: 'deleted',
    });
    return successResponse({
      deleted: true,
      permanent: true,
      message: decision.message,
    });
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : 'Failed to delete supplier';
    if (errorMsg.includes('not found')) {
      return errorResponse('Supplier not found', 404);
    }
    return errorResponse(errorMsg, 500);
  }
}
