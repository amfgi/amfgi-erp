import { auth } from '@/auth';
import { ensureAccountingDefaults } from '@/lib/accounting/defaults';
import { prisma } from '@/lib/db/prisma';
import { successResponse, errorResponse } from '@/lib/utils/apiResponse';
import { serializeCustomerWithContacts, syncCustomerContacts } from '@/lib/partyContacts';
import { publishLiveUpdate } from '@/lib/live-updates/server';
import {
  partyListPartyFieldsSchema,
  primaryFromPartyContacts,
  prismaPartyFieldsFromBody,
} from '@/lib/partyListRecordPayload';
import { parseListLimit, parseListOffset } from '@/lib/pagination/serverList';
import {
  ReceivableError,
  assignCustomerReceivable,
  emptyReceivableLink,
  receivableLinksForCustomers,
  type ReceivableChoice,
} from '@/lib/customers/customerReceivable';
import { canManageAccounting } from '@/lib/accounting/access';
import { canViewCustomerPayments } from '@/lib/customers/customerHistoryRules';
import { loadReceivablesForCustomers } from '@/lib/customers/customerLedger';
import { customerNameProblem } from '@/lib/customers/customerName';
import { salesAccess } from '@/lib/sales/access';
import { filsToAmount } from '@/lib/suppliers/supplierHistoryRules';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';

const receivableLedgerSchema = z.union([
  z.object({ mode: z.literal('own') }),
  z.object({ mode: z.literal('existing'), accountId: z.string() }),
]);

/** Body matches party lists API field names for license/TRN/contacts; see API-party-lists.md */
const CustomerSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter the customer name.').max(100, 'The customer name can be at most 100 characters.'),
    contactPerson: z.string().max(100).optional(),
    phone: z.string().max(30).optional(),
    email: z.union([z.string().email(), z.literal('')]).optional(),
    address: z.string().max(500).optional(),
    receivableLedger: receivableLedgerSchema.optional(),
  })
  .merge(partyListPartyFieldsSchema);

type CustomerRecord = Parameters<typeof serializeCustomerWithContacts>[0];

async function presentCustomers(companyId: string, customers: CustomerRecord[]) {
  const links = await receivableLinksForCustomers(prisma, companyId, customers);
  return customers.map((customer) => ({
    ...serializeCustomerWithContacts(customer),
    receivableLedger: links.get(customer.id) ?? emptyReceivableLink(),
  }));
}

function jobSearchWhere(companyId: string, search: string): Prisma.JobWhereInput {
  return {
    companyId,
    OR: [
      { jobNumber: { contains: search, mode: 'insensitive' } },
      { description: { contains: search, mode: 'insensitive' } },
      { site: { contains: search, mode: 'insensitive' } },
      { projectName: { contains: search, mode: 'insensitive' } },
    ],
  };
}

/** Job counts shown on each row of the customer list. */
async function jobStatsForCustomers(companyId: string, customerIds: string[], search: string) {
  const stats = new Map(customerIds.map((id) => [id, { totalJobs: 0, activeJobs: 0, variations: 0, matchedJobs: 0 }]));
  if (customerIds.length === 0) return stats;
  const theirs = { companyId, customerId: { in: customerIds } };
  const [main, variations, matched] = await Promise.all([
    prisma.job.groupBy({ by: ['customerId', 'status'], where: { ...theirs, parentJobId: null }, _count: { _all: true } }),
    prisma.job.groupBy({ by: ['customerId'], where: { ...theirs, parentJobId: { not: null } }, _count: { _all: true } }),
    search
      ? prisma.job.groupBy({ by: ['customerId'], where: { AND: [theirs, jobSearchWhere(companyId, search)] }, _count: { _all: true } })
      : [],
  ]);
  for (const row of main) {
    const entry = stats.get(row.customerId);
    if (!entry) continue;
    entry.totalJobs += row._count._all;
    if (row.status === 'ACTIVE') entry.activeJobs += row._count._all;
  }
  for (const row of variations) {
    const entry = stats.get(row.customerId);
    if (entry) entry.variations = row._count._all;
  }
  for (const row of matched) {
    const entry = stats.get(row.customerId);
    if (entry) entry.matchedJobs = row._count._all;
  }
  return stats;
}

async function buildCustomerListWhere(
  companyId: string,
  opts: {
    status: string | null;
    search: string;
  },
): Promise<Prisma.CustomerWhereInput> {
  const where: Prisma.CustomerWhereInput = { companyId };

  if (opts.status === 'active') where.isActive = true;
  if (opts.status === 'inactive') where.isActive = false;

  if (!opts.search) return where;

  const searchOr: Prisma.CustomerWhereInput[] = [
    { name: { contains: opts.search, mode: 'insensitive' } },
    { contactPerson: { contains: opts.search, mode: 'insensitive' } },
    { phone: { contains: opts.search, mode: 'insensitive' } },
    { email: { contains: opts.search, mode: 'insensitive' } },
    { address: { contains: opts.search, mode: 'insensitive' } },
    { trnNumber: { contains: opts.search, mode: 'insensitive' } },
    { tradeLicenseNumber: { contains: opts.search, mode: 'insensitive' } },
    {
      contacts: {
        some: {
          OR: [
            { contactName: { contains: opts.search, mode: 'insensitive' } },
            { phone: { contains: opts.search, mode: 'insensitive' } },
            { email: { contains: opts.search, mode: 'insensitive' } },
          ],
        },
      },
    },
  ];

  const jobsWithMatch = await prisma.job.findMany({
    where: jobSearchWhere(companyId, opts.search),
    select: { customerId: true },
    distinct: ['customerId'],
  });

  const customerIdsFromJobs = jobsWithMatch.map((job) => job.customerId);
  if (customerIdsFromJobs.length > 0) {
    searchOr.push({ id: { in: customerIdsFromJobs } });
  }

  return { ...where, OR: searchOr };
}

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!session.user.isSuperAdmin && !session.user.permissions.includes('customer.view')) {
    return errorResponse('Forbidden', 403);
  }

  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);
  const companyId = session.user.activeCompanyId;

  const { searchParams } = new URL(req.url);
  const limitParam = searchParams.get('limit');

  try {
    if (limitParam !== null) {
      const limit = parseListLimit(limitParam);
      const offset = parseListOffset(searchParams.get('offset'));
      const search = searchParams.get('search')?.trim() ?? '';
      const status = searchParams.get('status');

      const where = await buildCustomerListWhere(companyId, { status, search });

      const [total, customers] = await Promise.all([
        prisma.customer.count({ where }),
        prisma.customer.findMany({
          where,
          orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
          skip: offset,
          take: limit,
          include: {
            contacts: {
              orderBy: { sortOrder: 'asc' },
            },
          },
        }),
      ]);

      const canViewMoney = canViewCustomerPayments(salesAccess(session.user), canManageAccounting(session.user));
      const [presented, jobStats, receivables] = await Promise.all([
        presentCustomers(companyId, customers),
        jobStatsForCustomers(companyId, customers.map((customer) => customer.id), search),
        canViewMoney ? loadReceivablesForCustomers(prisma, companyId, customers) : null,
      ]);

      return successResponse({
        items: presented.map((customer) => ({
          ...customer,
          jobStats: jobStats.get(customer.id),
          // Null when this user may not see money.
          openReceivable: receivables ? filsToAmount(receivables.get(customer.id) ?? 0) : null,
        })),
        total,
      });
    }

    const customers = await prisma.customer.findMany({
      where: { companyId },
      orderBy: { name: 'asc' },
      include: {
        contacts: {
          orderBy: { sortOrder: 'asc' },
        },
      },
    });
    return successResponse(await presentCustomers(companyId, customers));
  } catch {
    return errorResponse('Failed to fetch customers', 500);
  }
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!session.user.isSuperAdmin && !session.user.permissions.includes('customer.create')) {
    return errorResponse('Forbidden', 403);
  }

  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);
  const companyId = session.user.activeCompanyId;

  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { customerSourceMode: true },
  });
  if (company?.customerSourceMode === 'EXTERNAL_ONLY') {
    return errorResponse(
      'Manual customer creation is disabled. This company is set to external-only customers (use the integration API or party lists sync).',
      403
    );
  }

  const body = await req.json();
  const parsed = CustomerSchema.safeParse(body);
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message ?? 'Validation error', 422);

  try {
    const p = parsed.data;
    const nameProblem = await customerNameProblem(prisma, { companyId, name: p.name });
    if (nameProblem) return errorResponse(nameProblem, 409);
    const party = prismaPartyFieldsFromBody(p);
    const fromContacts = primaryFromPartyContacts(p.contacts);
    const contactPersonFallback = p.contactPerson?.trim() || null;
    const phoneFallback = p.phone?.trim() || null;
    const customer = await prisma.$transaction(async (tx) => {
      await ensureAccountingDefaults(tx, companyId);
      const created = await tx.customer.create({
        data: {
          companyId,
          name: p.name,
          email: p.email?.trim() ? p.email.trim() : null,
          address: p.address?.trim() || null,
          contactPerson: fromContacts.contactPerson ?? contactPersonFallback,
          phone: fromContacts.phone ?? phoneFallback,
          tradeLicenseNumber: party.tradeLicenseNumber,
          tradeLicenseAuthority: party.tradeLicenseAuthority,
          tradeLicenseExpiry: party.tradeLicenseExpiry,
          trnNumber: party.trnNumber,
          trnExpiry: party.trnExpiry,
          isActive: true,
          source: 'LOCAL',
          externalPartyId: null,
        },
      });
      await syncCustomerContacts(tx, {
        companyId,
        customerId: created.id,
        contacts: party.contacts,
      });
      if (p.receivableLedger) {
        await assignCustomerReceivable(tx, companyId, created.id, p.receivableLedger satisfies ReceivableChoice);
      }
      return tx.customer.findUniqueOrThrow({
        where: { id: created.id },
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
      action: 'created',
    });
    const [presented] = await presentCustomers(companyId, [customer]);
    return successResponse(presented, 201);
  } catch (err: unknown) {
    if (err instanceof ReceivableError) return errorResponse(err.message, 422);
    const errorMsg = err instanceof Error ? err.message : 'Failed to create customer';
    if (errorMsg.includes('Unique constraint failed')) {
      return errorResponse('Customer name already exists for this company', 409);
    }
    return errorResponse(errorMsg, 500);
  }
}
