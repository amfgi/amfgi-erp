import { auth }            from '@/auth';
import { DEFAULT_CURRENCY_CHOICES } from '@/lib/money/currencies';
import { canAccessSettingsPrintFormat } from '@/lib/auth/settingsAccess';
import { prisma }          from '@/lib/db/prisma';
import { GLOBAL_LIVE_UPDATE_COMPANY_ID, publishLiveUpdate } from '@/lib/live-updates/server';
import { checkCompanyDeleteEligibility } from '@/lib/companies/checkCompanyDeleteEligibility';
import { deleteCompanyIfEligible } from '@/lib/companies/deleteCompany';
import { ensureCompanyFallbackWarehouse } from '@/lib/warehouses/companyWarehouseMode';
import { successResponse, errorResponse } from '@/lib/utils/apiResponse';
import { normalizeCompanyPrintTemplateShape } from '@/lib/utils/companyPrintTemplates';
import { normalizeStockControlSettings, mergeStockControlSettingsIntoCompanySettings } from '@/lib/stock-control/settings';
import { Prisma }          from '@prisma/client';
import { z }               from 'zod';

const SignerSchema = z.object({
  name: z.string().trim().max(120),
  phone: z.string().trim().max(50),
  title: z.string().trim().max(120),
  email: z.string().trim().max(160),
});

const UpdateSchema = z.object({
  name:           z.string().min(1).max(100).optional(),
  description:    z.string().max(300).optional(),
  isActive:       z.boolean().optional(),
  address:        z.string().max(500).optional(),
  phone:          z.string().max(50).optional(),
  email:          z.string().email().optional().or(z.literal('')),
  printTemplates: z.any().optional(),
  externalCompanyId: z.string().max(120).optional().or(z.literal('')),
  jobSourceMode: z.enum(['HYBRID', 'EXTERNAL_ONLY', 'INTERNAL_ONLY']).optional(),
  customerSourceMode: z.enum(['HYBRID', 'EXTERNAL_ONLY', 'INTERNAL_ONLY']).optional(),
  supplierSourceMode: z.enum(['HYBRID', 'EXTERNAL_ONLY', 'INTERNAL_ONLY']).optional(),
  jobCostingSettings: z.any().optional(),
  operationalSettings: z
    .object({
      currencyCode: z.string().trim().min(3).max(3).optional(),
      deliveryNoteCreatesDispatch: z.boolean().optional(),
      quotationInfo: z
        .object({
          trn: z.string().trim().max(40),
          companyName: z.string().trim().max(200),
          left: SignerSchema,
          right: SignerSchema,
        })
        .optional(),
    })
    .optional(),
});

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  const { id } = await params;

  const company = await prisma.company.findUnique({
    where: { id },
    include: {
      stockFallbackWarehouse: {
        select: { id: true, name: true },
      },
    },
  });
  if (!company) return errorResponse('Company not found', 404);

  return successResponse(normalizeCompanyPrintTemplateShape(company as Record<string, unknown>));
}

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);

  const isSA = session.user.isSuperAdmin ?? false;
  const perms = (session.user.permissions ?? []) as string[];
  const canManageSettings = isSA || perms.includes('settings.manage');
  const settingsUser = { isSuperAdmin: isSA, permissions: perms };
  const canEditPrintTemplates = canAccessSettingsPrintFormat(settingsUser);

  const { id } = await params;

  const body   = await req.json();
  const parsed = UpdateSchema.safeParse(body);
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message ?? 'Validation error', 422);

  // Non-SA can only update profile fields (address, phone, email) for their own company
  // SA can update anything including name, description, isActive
  if (!isSA) {
    const restrictedFields = ['name', 'description', 'isActive'];
    const hasRestrictedFields = restrictedFields.some((field) => parsed.data[field as keyof typeof parsed.data] !== undefined);
    if (hasRestrictedFields) {
      return errorResponse('Forbidden', 403);
    }
    if (id !== session.user.activeCompanyId) {
      return errorResponse('Forbidden', 403);
    }

    const profileFields = ['address', 'phone', 'email'] as const;
    const touchesProfile = profileFields.some((field) => parsed.data[field] !== undefined);
    if (touchesProfile && !canManageSettings) {
      return errorResponse('Forbidden', 403);
    }
    if (parsed.data.printTemplates !== undefined && !canEditPrintTemplates) {
      return errorResponse('Forbidden', 403);
    }

    const allowedNonSaFields = new Set<string>([...profileFields, 'printTemplates']);
    if (canManageSettings) allowedNonSaFields.add('operationalSettings');
    const hasDisallowedFields = Object.entries(parsed.data).some(
      ([field, value]) => value !== undefined && !allowedNonSaFields.has(field),
    );
    if (hasDisallowedFields) {
      return errorResponse('Forbidden', 403);
    }
  }

  const update: Prisma.CompanyUpdateInput = {};
  if (isSA && parsed.data.name !== undefined) update.name = parsed.data.name;
  if (isSA && parsed.data.description !== undefined) update.description = parsed.data.description;
  if (isSA && parsed.data.isActive !== undefined) update.isActive = parsed.data.isActive;
  if (parsed.data.address !== undefined) update.address = parsed.data.address;
  if (parsed.data.phone !== undefined) update.phone = parsed.data.phone;
  if (parsed.data.email !== undefined) update.email = parsed.data.email;
  if (parsed.data.printTemplates !== undefined) update.printTemplates = parsed.data.printTemplates;
  if (isSA && parsed.data.externalCompanyId !== undefined) {
    update.externalCompanyId = parsed.data.externalCompanyId || null;
  }
  if (isSA && parsed.data.jobSourceMode !== undefined) {
    update.jobSourceMode = parsed.data.jobSourceMode;
  }
  if (isSA && parsed.data.customerSourceMode !== undefined) {
    update.customerSourceMode = parsed.data.customerSourceMode;
  }
  if (isSA && parsed.data.supplierSourceMode !== undefined) {
    update.supplierSourceMode = parsed.data.supplierSourceMode;
  }
  if (isSA && parsed.data.jobCostingSettings !== undefined) {
    update.jobCostingSettings = mergeStockControlSettingsIntoCompanySettings(
      parsed.data.jobCostingSettings,
      normalizeStockControlSettings(
        parsed.data.jobCostingSettings &&
          typeof parsed.data.jobCostingSettings === 'object' &&
          !Array.isArray(parsed.data.jobCostingSettings)
          ? (parsed.data.jobCostingSettings as { stockControl?: unknown }).stockControl
          : undefined
      )
    );
  }
  const nextCurrency = isSA ? parsed.data.operationalSettings?.currencyCode?.toUpperCase() : undefined;
  if (nextCurrency && !DEFAULT_CURRENCY_CHOICES.some((currency) => currency.code === nextCurrency)) {
    return errorResponse('Choose a default currency from the list', 422);
  }

  const company = await prisma.$transaction(async (tx) => {
    const existing = await tx.company.findUniqueOrThrow({
      where: { id },
      select: { operationalSettings: true },
    });

    if ((isSA || canManageSettings) && parsed.data.operationalSettings !== undefined) {
      const currentOperational =
        existing.operationalSettings &&
        typeof existing.operationalSettings === 'object' &&
        !Array.isArray(existing.operationalSettings)
          ? (existing.operationalSettings as Record<string, unknown>)
          : {};

      const nextOperationalSettings: Record<string, unknown> = {
        ...currentOperational,
        ...(isSA && parsed.data.operationalSettings.currencyCode
          ? { currencyCode: parsed.data.operationalSettings.currencyCode.toUpperCase() }
          : {}),
        ...(typeof parsed.data.operationalSettings.deliveryNoteCreatesDispatch === 'boolean'
          ? {
              deliveryNoteCreatesDispatch: parsed.data.operationalSettings.deliveryNoteCreatesDispatch,
            }
          : {}),
        ...(parsed.data.operationalSettings.quotationInfo
          ? { quotationInfo: parsed.data.operationalSettings.quotationInfo }
          : {}),
      };
      update.operationalSettings = nextOperationalSettings as Prisma.InputJsonValue;
    }

    const updated = await tx.company.update({
      where: { id },
      data: update,
    });

    await ensureCompanyFallbackWarehouse(tx, id);

    return tx.company.findUniqueOrThrow({
      where: { id: updated.id },
      include: {
        stockFallbackWarehouse: {
          select: { id: true, name: true },
        },
      },
    });
  });

  if (!company) return errorResponse('Company not found', 404);
  publishLiveUpdate({
    companyId: GLOBAL_LIVE_UPDATE_COMPANY_ID,
    channel: 'admin',
    entity: 'company',
    action: 'updated',
  });
  return successResponse(normalizeCompanyPrintTemplateShape(company as Record<string, unknown>));
}

export async function DELETE(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!session.user.isSuperAdmin) return errorResponse('Forbidden', 403);

  const { id } = await params;

  try {
    await prisma.$transaction(async (tx) => {
      await deleteCompanyIfEligible(tx, id);
    });

    publishLiveUpdate({
      companyId: GLOBAL_LIVE_UPDATE_COMPANY_ID,
      channel: 'admin',
      entity: 'company',
      action: 'deleted',
    });

    return successResponse({ deleted: true, id });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to delete company';
    if (message.includes('not found')) return errorResponse('Company not found', 404);
    if (message.includes('Cannot delete company') || message.includes('cannot be deleted')) {
      return errorResponse(message, 400);
    }
    return errorResponse(message, 500);
  }
}
