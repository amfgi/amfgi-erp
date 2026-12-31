import { auth } from '@/auth';
import { prisma } from '@/lib/db/prisma';
import {
  checkJobDeleteEligibility,
  type JobDeleteCheckResult,
} from '@/lib/jobs/checkJobDeleteEligibility';
import {
  serializeJobWithContacts,
  syncJobContacts,
} from '@/lib/jobs/jobContacts';
import {
  normalizeRequiredExpertiseNames,
  serializeRequiredExpertises,
  syncJobRequiredExpertises,
} from '@/lib/jobs/jobRequiredExpertises';
import { cleanLpoNumber, followJobLpoNumber } from '@/lib/jobs/jobLpoNumber';
import { publishLiveUpdate } from '@/lib/live-updates/server';
import { canViewJobDetailForHrPicker } from '@/lib/permissions/stockModuleAccess';
import { successResponse, errorResponse } from '@/lib/utils/apiResponse';
import { decimalEqualsNullable, decimalToNumber } from '@/lib/utils/decimal';
import { z } from 'zod';

const UpdateSchema = z.object({
  customerId:     z.string().min(1).optional(),
  description:    z.string().max(1000).optional(),
  site:           z.string().max(200).optional(),
  address:        z.string().max(2000).optional(),
  locationName:   z.string().max(200).optional(),
  locationLat:    z.number().optional(),
  locationLng:    z.number().optional(),
  status:         z.enum(['ACTIVE', 'COMPLETED', 'ON_HOLD', 'CANCELLED']).optional(),
  startDate:      z.string().optional(),
  endDate:        z.string().optional(),
  quotationNumber: z.string().max(100).optional(),
  quotationDate:   z.string().optional(),
  lpoNumber:      z.string().max(100).optional(),
  lpoDate:         z.string().optional(),
  lpoValue:        z.number().finite().optional(),
  projectName:    z.string().max(200).optional(),
  projectDetails: z.string().max(2000).optional(),
  projectType:    z.string().max(120).optional(),
  projectQtyArea: z.string().max(500).optional(),
  contactPerson:  z.string().max(200).nullable().optional(),
  contactsJson:   z.array(z.any()).optional(),
  salesPerson:    z.string().max(200).optional(),
  jobWorkValue:   z.number().positive().finite().optional(),
  requiredExpertises: z.array(z.string().min(1).max(120)).optional(),
  finishedGoods:  z.array(z.object({
    materialId:   z.string(),
    materialName: z.string(),
    quantity:     z.number().positive(),
  })).optional(),
  executionProgressStatus: z.enum(['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'ON_HOLD']).optional(),
  executionProgressPercent: z.number().min(0).max(100).optional(),
  executionPlannedStartDate: z.string().optional().nullable(),
  executionPlannedEndDate: z.string().optional().nullable(),
  executionActualStartDate: z.string().optional().nullable(),
  executionActualEndDate: z.string().optional().nullable(),
  executionProgressNote: z.string().max(4000).optional().nullable(),
});

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!canViewJobDetailForHrPicker(session.user.permissions, session.user.isSuperAdmin ?? false)) {
    return errorResponse('Forbidden', 403);
  }

  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const { id } = await params;
  const job = await prisma.job.findFirst({
    where: {
      id,
      companyId: session.user.activeCompanyId,
    },
    include: {
      contacts: {
        orderBy: { sortOrder: 'asc' },
      },
      requiredExpertiseLinks: {
        orderBy: { sortOrder: 'asc' },
        select: {
          sortOrder: true,
          expertise: {
            select: { name: true },
          },
        },
      },
      customer: {
        select: { id: true, name: true },
      },
    },
  });
  if (!job) return errorResponse('Job not found', 404);
  const serialized = serializeRequiredExpertises(serializeJobWithContacts(job));
  return successResponse({
    ...serialized,
    customerName: job.customer?.name ?? null,
  });
}

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!session.user.isSuperAdmin && !session.user.permissions.includes('job.edit')) {
    return errorResponse('Forbidden', 403);
  }

  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);
  const companyId = session.user.activeCompanyId;

  const { id } = await params;
  const body = await req.json();
  const parsed = UpdateSchema.safeParse(body);
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message ?? 'Validation error', 422);

  const requiredExpertises =
    parsed.data.requiredExpertises === undefined
      ? undefined
      : normalizeRequiredExpertiseNames(parsed.data.requiredExpertises);

  try {
    const before = await prisma.job.findUnique({
      where: { id },
      select: { lpoValue: true, lpoNumber: true },
    });
    const updateData: Record<string, unknown> = {};

    // Only include fields that were explicitly provided
    if (parsed.data.customerId !== undefined) updateData.customerId = parsed.data.customerId;
    if (parsed.data.description !== undefined) updateData.description = parsed.data.description;
    if (parsed.data.site !== undefined) updateData.site = parsed.data.site;
    if (parsed.data.address !== undefined) updateData.address = parsed.data.address;
    if (parsed.data.locationName !== undefined) updateData.locationName = parsed.data.locationName;
    if (parsed.data.locationLat !== undefined) updateData.locationLat = parsed.data.locationLat;
    if (parsed.data.locationLng !== undefined) updateData.locationLng = parsed.data.locationLng;
    if (parsed.data.status !== undefined) updateData.status = parsed.data.status;
    if (parsed.data.startDate !== undefined) updateData.startDate = parsed.data.startDate ? new Date(`${parsed.data.startDate}T00:00:00Z`) : null;
    if (parsed.data.endDate !== undefined) updateData.endDate = parsed.data.endDate ? new Date(`${parsed.data.endDate}T00:00:00Z`) : null;
    if (parsed.data.quotationNumber !== undefined) updateData.quotationNumber = parsed.data.quotationNumber;
    if (parsed.data.quotationDate !== undefined) updateData.quotationDate = parsed.data.quotationDate ? new Date(`${parsed.data.quotationDate}T00:00:00Z`) : null;
    if (parsed.data.lpoNumber !== undefined) updateData.lpoNumber = cleanLpoNumber(parsed.data.lpoNumber);
    if (parsed.data.lpoDate !== undefined) updateData.lpoDate = parsed.data.lpoDate ? new Date(`${parsed.data.lpoDate}T00:00:00Z`) : null;
    if (parsed.data.lpoValue !== undefined) updateData.lpoValue = decimalToNumber(parsed.data.lpoValue);
    if (parsed.data.projectName !== undefined) updateData.projectName = parsed.data.projectName;
    if (parsed.data.projectDetails !== undefined) updateData.projectDetails = parsed.data.projectDetails;
    if (parsed.data.projectType !== undefined) updateData.projectType = parsed.data.projectType?.trim() || null;
    if (parsed.data.projectQtyArea !== undefined) updateData.projectQtyArea = parsed.data.projectQtyArea?.trim() || null;
    if (parsed.data.contactPerson !== undefined) updateData.contactPerson = parsed.data.contactPerson?.trim() || null;
    if (parsed.data.salesPerson !== undefined) updateData.salesPerson = parsed.data.salesPerson;
    if (parsed.data.jobWorkValue !== undefined) updateData.jobWorkValue = decimalToNumber(parsed.data.jobWorkValue);
    if (parsed.data.finishedGoods !== undefined) {
      updateData.finishedGoods = (parsed.data.finishedGoods && parsed.data.finishedGoods.length > 0) ? parsed.data.finishedGoods : [];
    }
    if (parsed.data.executionProgressStatus !== undefined) {
      updateData.executionProgressStatus = parsed.data.executionProgressStatus;
    }
    if (parsed.data.executionProgressPercent !== undefined) {
      updateData.executionProgressPercent = decimalToNumber(parsed.data.executionProgressPercent);
    }
    if (parsed.data.executionPlannedStartDate !== undefined) {
      updateData.executionPlannedStartDate = parsed.data.executionPlannedStartDate
        ? new Date(`${parsed.data.executionPlannedStartDate}T00:00:00Z`)
        : null;
    }
    if (parsed.data.executionPlannedEndDate !== undefined) {
      updateData.executionPlannedEndDate = parsed.data.executionPlannedEndDate
        ? new Date(`${parsed.data.executionPlannedEndDate}T00:00:00Z`)
        : null;
    }
    if (parsed.data.executionActualStartDate !== undefined) {
      updateData.executionActualStartDate = parsed.data.executionActualStartDate
        ? new Date(`${parsed.data.executionActualStartDate}T00:00:00Z`)
        : null;
    }
    if (parsed.data.executionActualEndDate !== undefined) {
      updateData.executionActualEndDate = parsed.data.executionActualEndDate
        ? new Date(`${parsed.data.executionActualEndDate}T00:00:00Z`)
        : null;
    }
    if (parsed.data.executionProgressNote !== undefined) {
      updateData.executionProgressNote = parsed.data.executionProgressNote?.trim() || null;
    }
    if (
      parsed.data.executionProgressStatus !== undefined ||
      parsed.data.executionProgressPercent !== undefined ||
      parsed.data.executionPlannedStartDate !== undefined ||
      parsed.data.executionPlannedEndDate !== undefined ||
      parsed.data.executionActualStartDate !== undefined ||
      parsed.data.executionActualEndDate !== undefined ||
      parsed.data.executionProgressNote !== undefined
    ) {
      updateData.executionProgressUpdatedAt = new Date();
    }

    const job = await prisma.$transaction(async (tx) => {
      const updated = await tx.job.update({
        where: { id },
        data: updateData,
        include: {
          contacts: {
            orderBy: { sortOrder: 'asc' },
          },
          requiredExpertiseLinks: {
            orderBy: { sortOrder: 'asc' },
            select: {
              sortOrder: true,
              expertise: {
                select: { name: true },
              },
            },
          },
          customer: {
            select: { id: true, name: true },
          },
        },
      });
      if (parsed.data.lpoNumber !== undefined) {
        await followJobLpoNumber(tx, { companyId, jobId: updated.id, previous: before?.lpoNumber ?? null, next: updated.lpoNumber });
      }
      if (parsed.data.contactsJson !== undefined) {
        await syncJobContacts(tx, {
          companyId,
          jobId: updated.id,
          contacts: parsed.data.contactsJson,
        });
      }
      if (requiredExpertises !== undefined) {
        await syncJobRequiredExpertises(tx, {
          companyId,
          jobId: updated.id,
          names: requiredExpertises,
        });
      }
      if (parsed.data.lpoValue !== undefined && !decimalEqualsNullable(before?.lpoValue, parsed.data.lpoValue)) {
        await tx.jobLpoValueHistory.create({
          data: {
            companyId,
            jobId: updated.id,
            previousValue: before?.lpoValue ?? null,
            newValue: decimalToNumber(parsed.data.lpoValue) ?? null,
            changedBy: session.user.id,
            source: 'manual',
            note: 'Updated from AMFGI job form',
          },
        });
      }
      return tx.job.findUniqueOrThrow({
        where: { id: updated.id },
        include: {
          contacts: {
            orderBy: { sortOrder: 'asc' },
          },
          requiredExpertiseLinks: {
            orderBy: { sortOrder: 'asc' },
            select: {
              sortOrder: true,
              expertise: {
                select: { name: true },
              },
            },
          },
          customer: {
            select: { id: true, name: true },
          },
        },
      });
    });
    publishLiveUpdate({
      companyId,
      channel: 'jobs',
      entity: 'job',
      action: 'updated',
    });
    return successResponse(serializeRequiredExpertises(serializeJobWithContacts(job)));
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : 'Failed to update job';
    if (errorMsg.includes('not found')) {
      return errorResponse('Job not found', 404);
    }
    return errorResponse(errorMsg, 500);
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!session.user.isSuperAdmin && !session.user.permissions.includes('job.delete')) {
    return errorResponse('Forbidden', 403);
  }

  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);
  const companyId = session.user.activeCompanyId;

  const { id } = await params;

  try {
    const eligibility = await checkJobDeleteEligibility(prisma, companyId, id);

    if (eligibility.deleteBlockedReason === 'external_api') {
      return errorResponse('Synced jobs cannot be deleted. Put the job on hold or cancel it instead.', 400);
    }

    if (!eligibility.canDelete) {
      const summary = formatDeleteBlockMessage(eligibility);
      return errorResponse(summary, 400);
    }

    await prisma.job.delete({
      where: { companyId_id: { companyId, id } },
    });
    publishLiveUpdate({
      companyId,
      channel: 'jobs',
      entity: 'job',
      action: 'deleted',
    });
    return successResponse({ deleted: true, permanent: true });
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : 'Failed to delete job';
    if (errorMsg.includes('not found')) {
      return errorResponse('Job not found', 404);
    }
    return errorResponse(errorMsg, 500);
  }
}

function formatDeleteBlockMessage(eligibility: JobDeleteCheckResult) {
  const parts = eligibility.links.map((link) => {
    const noun = link.count === 1 ? link.label.toLowerCase() : `${link.label.toLowerCase()}s`;
    return `${link.count} ${noun}`;
  });
  const detail = parts.length > 0 ? parts.join(', ') : `${eligibility.totalLinkedCount} linked record(s)`;
  const subject = eligibility.isVariation ? 'variation' : 'job';
  return `Cannot delete this ${subject}: ${detail}. Put it on hold or cancel it instead.`;
}
