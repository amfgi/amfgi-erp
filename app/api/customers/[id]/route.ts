import { auth } from '@/auth';
import { ensureAccountingDefaults } from '@/lib/accounting/defaults';
import { prisma } from '@/lib/db/prisma';
import { successResponse, errorResponse } from '@/lib/utils/apiResponse';
import { applyPartialPartyFieldsToUpdate, partyListPartyFieldsSchema } from '@/lib/partyListRecordPayload';
import { serializeCustomerWithContacts, syncCustomerContacts } from '@/lib/partyContacts';
import { publishLiveUpdate } from '@/lib/live-updates/server';
import {
  ReceivableError,
  assignCustomerReceivable,
  emptyReceivableLink,
  receivableLinksForCustomers,
  type ReceivableChoice,
} from '@/lib/customers/customerReceivable';
import { carryCustomerRename, customerNameProblem } from '@/lib/customers/customerName';
import { loadCustomerDeleteDecision } from '@/lib/customers/loadCustomerDeleteDecision';
import { deleteFromDrive } from '@/lib/utils/googleDrive';
import { z } from 'zod';

const receivableLedgerSchema = z.union([
  z.object({ mode: z.literal('own') }),
  z.object({ mode: z.literal('existing'), accountId: z.string() }),
]);

const UpdateSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter the customer name.').max(100, 'The customer name can be at most 100 characters.').optional(),
    contactPerson: z.string().max(100).optional(),
    phone: z.string().max(30).optional(),
    email: z.union([z.string().email(), z.literal('')]).optional(),
    address: z.string().max(500).optional(),
    isActive: z.boolean().optional(),
    receivableLedger: receivableLedgerSchema.optional(),
  })
  .merge(partyListPartyFieldsSchema.partial());

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!session.user.isSuperAdmin && !session.user.permissions.includes('customer.view')) {
    return errorResponse('Forbidden', 403);
  }

  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);
  const companyId = session.user.activeCompanyId;

  const { id } = await params;
  const customer = await prisma.customer.findFirst({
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
  if (!customer) return errorResponse('Customer not found', 404);
  const links = await receivableLinksForCustomers(prisma, companyId, [customer]);
  return successResponse({
    ...serializeCustomerWithContacts(customer),
    receivableLedger: links.get(customer.id) ?? emptyReceivableLink(),
  });
}

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!session.user.isSuperAdmin && !session.user.permissions.includes('customer.edit')) {
    return errorResponse('Forbidden', 403);
  }

  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);
  const companyId = session.user.activeCompanyId;

  const { id } = await params;
  const body = (await req.json()) as Record<string, unknown>;
  const parsed = UpdateSchema.safeParse(body);
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message ?? 'Validation error', 422);

  try {
    const updateData: Record<string, unknown> = {};
    const d = parsed.data;
    if (d.name !== undefined) updateData.name = d.name;
    if (d.contactPerson !== undefined) updateData.contactPerson = d.contactPerson?.trim() || null;
    if (d.phone !== undefined) updateData.phone = d.phone?.trim() || null;
    if (d.email !== undefined) updateData.email = d.email?.trim() ? d.email.trim() : null;
    if (d.address !== undefined) updateData.address = d.address?.trim() || null;
    if (d.isActive !== undefined) updateData.isActive = d.isActive;
    applyPartialPartyFieldsToUpdate(d, body, updateData);

    const existing = await prisma.customer.findFirst({
      where: { id, companyId },
    });
    if (!existing) return errorResponse('Customer not found', 404);
    // Checked only on a change of name, so an older record that shares a name can still be edited.
    const renamed = d.name !== undefined && d.name !== existing.name.trim();
    if (d.name !== undefined && d.name.toLowerCase() !== existing.name.trim().toLowerCase()) {
      const nameProblem = await customerNameProblem(prisma, { companyId, name: d.name, exceptCustomerId: id });
      if (nameProblem) return errorResponse(nameProblem, 409);
    }

    const updated = await prisma.$transaction(async (tx) => {
      await ensureAccountingDefaults(tx, companyId);
      const customer = await tx.customer.update({
        where: { id },
        data: updateData,
      });
      if (renamed) await carryCustomerRename(tx, { companyId, customerId: id, from: existing.name, to: customer.name });
      if (Object.prototype.hasOwnProperty.call(body, 'contacts')) {
        await syncCustomerContacts(tx, {
          companyId,
          customerId: customer.id,
          contacts: d.contacts,
        });
      }
      if (d.receivableLedger) {
        await assignCustomerReceivable(tx, companyId, customer.id, d.receivableLedger satisfies ReceivableChoice);
      }
      return tx.customer.findUniqueOrThrow({
        where: { id: customer.id },
        include: {
          contacts: {
            orderBy: { sortOrder: 'asc' },
          },
        },
      });
    });
    publishLiveUpdate({
      companyId,
      channel: 'customers',
      entity: 'customer',
      action: 'updated',
    });
    const links = await receivableLinksForCustomers(prisma, companyId, [updated]);
    return successResponse({
      ...serializeCustomerWithContacts(updated),
      receivableLedger: links.get(updated.id) ?? emptyReceivableLink(),
    });
  } catch (err: unknown) {
    if (err instanceof ReceivableError) return errorResponse(err.message, 422);
    const errorMsg = err instanceof Error ? err.message : 'Failed to update customer';
    if (errorMsg.includes('not found')) {
      return errorResponse('Customer not found', 404);
    }
    if (errorMsg.includes('Unique constraint failed')) {
      return errorResponse('Customer name already exists for this company', 409);
    }
    return errorResponse(errorMsg, 500);
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!session.user.isSuperAdmin && !session.user.permissions.includes('customer.delete')) {
    return errorResponse('Forbidden', 403);
  }

  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const { id } = await params;

  try {
    const companyId = session.user.activeCompanyId;
    const customer = await prisma.customer.findFirst({
      where: { id, companyId },
    });
    if (!customer) return errorResponse('Customer not found', 404);

    if (customer.source === 'PARTY_API_SYNC') {
      return errorResponse(
        'Customers synced from the party lists API cannot be removed from here. Deactivate the record instead.',
        403
      );
    }

    const decision = await loadCustomerDeleteDecision(prisma, { companyId, customerId: customer.id, source: customer.source });

    if (!decision.canHardDelete) {
      await prisma.customer.update({
        where: { id },
        data: { isActive: false },
      });
      publishLiveUpdate({
        companyId,
        channel: 'customers',
        entity: 'customer',
        action: 'updated',
      });
      return successResponse({
        deleted: true,
        permanent: false,
        message: decision.message,
      });
    }

    const driveFiles = await prisma.customerFile.findMany({
      where: { companyId, customerId: id },
      select: { driveFileId: true },
    });
    await prisma.customer.delete({ where: { id } });
    for (const file of driveFiles) {
      try {
        await deleteFromDrive(file.driveFileId, companyId, { missingOk: true });
      } catch (error) {
        console.error('Failed to remove customer file from Drive after delete', error);
      }
    }
    publishLiveUpdate({
      companyId,
      channel: 'customers',
      entity: 'customer',
      action: 'deleted',
    });
    return successResponse({ deleted: true, permanent: true, message: decision.message });
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : 'Failed to delete customer';
    if (errorMsg.includes('not found')) {
      return errorResponse('Customer not found', 404);
    }
    return errorResponse(errorMsg, 500);
  }
}
