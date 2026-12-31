import type { PrismaClient } from '@prisma/client';

import { canViewMaterialCost } from '@/lib/permissions/materialCost';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';

type SessionLineInput = {
  materialId: string;
  materialName: string;
  unit: string;
  warehouseId: string;
  systemQty: number;
  countedQty?: number | null;
  varianceQty: number;
  unitCost: number;
  sortOrder: number;
};

/**
 * The lines to save, each with its unit cost. A user who cannot see cost sends none, so theirs comes from the
 * saved count, or from the material on a new line.
 */
export async function countLinesWithCost<T extends { materialId: string; unitCost?: number | null }>(
  db: Pick<PrismaClient, 'material'>,
  user: { isSuperAdmin: boolean; permissions: string[] },
  companyId: string,
  lines: T[],
  savedLines: Array<{ materialId: string; unitCost: unknown }> = [],
): Promise<Array<T & { unitCost: number }>> {
  const seesCost = canViewMaterialCost(user.permissions, user.isSuperAdmin);
  if (seesCost && lines.every((line) => line.unitCost != null)) return lines as Array<T & { unitCost: number }>;

  const materials = await db.material.findMany({
    where: { companyId, id: { in: lines.map((line) => line.materialId) } },
    select: { id: true, unitCost: true },
  });
  const costs = new Map([
    ...materials.map((row) => [row.id, decimalToNumberOrZero(row.unitCost)] as const),
    ...savedLines.map((row) => [row.materialId, decimalToNumberOrZero(row.unitCost)] as const),
  ]);
  return lines.map((line) => ({
    ...line,
    unitCost: seesCost && line.unitCost != null ? line.unitCost : costs.get(line.materialId) ?? 0,
  }));
}

export function buildStockCountSessionSnapshot(args: {
  title: string;
  warehouseId: string;
  evidenceReference?: string | null;
  evidenceNotes?: string | null;
  notes?: string | null;
  status: string;
  lines: SessionLineInput[];
}) {
  return {
    title: args.title,
    warehouseId: args.warehouseId,
    evidenceReference: args.evidenceReference ?? null,
    evidenceNotes: args.evidenceNotes ?? null,
    notes: args.notes ?? null,
    status: args.status,
    lines: args.lines.map((line) => ({
      materialId: line.materialId,
      materialName: line.materialName,
      unit: line.unit,
      warehouseId: line.warehouseId,
      systemQty: line.systemQty,
      countedQty: line.countedQty ?? null,
      varianceQty: line.varianceQty,
      unitCost: line.unitCost,
      sortOrder: line.sortOrder,
    })),
  };
}

export function mapStockCountSessionLine(line: {
  id: string;
  materialId: string;
  materialName: string;
  unit: string;
  warehouseId: string;
  systemQty: unknown;
  countedQty: unknown;
  varianceQty: unknown;
  unitCost: unknown;
  sortOrder: number;
}) {
  return {
    id: line.id,
    materialId: line.materialId,
    materialName: line.materialName,
    unit: line.unit,
    warehouseId: line.warehouseId,
    systemQty: decimalToNumberOrZero(line.systemQty),
    countedQty: line.countedQty == null ? null : decimalToNumberOrZero(line.countedQty),
    varianceQty: decimalToNumberOrZero(line.varianceQty),
    unitCost: decimalToNumberOrZero(line.unitCost),
    sortOrder: line.sortOrder,
  };
}
