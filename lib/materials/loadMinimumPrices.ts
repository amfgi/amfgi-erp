import type { Prisma, PrismaClient } from '@prisma/client';

import { matchMaterial } from '@/lib/materials/matchMaterial';
import type { MinimumPriceMaterial, PricedLine } from '@/lib/materials/minimumPrice';
import { serializeMaterialUoms } from '@/lib/utils/materialUom';

type Db = PrismaClient | Prisma.TransactionClient;

/** The materials among these that have a minimum sale price, by id. */
export async function loadMinimumPrices(db: Db, companyId: string, materialIds: Array<string | null | undefined>): Promise<Map<string, MinimumPriceMaterial>> {
  const ids = [...new Set(materialIds.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return new Map();
  const rows = await db.material.findMany({
    where: { companyId, id: { in: ids }, minSalePrice: { gt: 0 } },
    select: {
      id: true,
      name: true,
      unit: true,
      stockType: true,
      minSalePrice: true,
      buyingUomId: true,
      sellingUomId: true,
      materialUoms: { include: { unit: { select: { id: true, name: true } } } },
    },
  });
  return new Map(rows.map((row) => [
    row.id,
    { ...row, minSalePrice: Number(row.minSalePrice), materialUoms: serializeMaterialUoms(row.materialUoms) },
  ]));
}

export type QuotedPrice = { item: string; unit: string | null; unitPrice: number };

/**
 * Quoted items are plain text, so each is linked to the material a proforma would fill in for it. One that names no
 * material, or more than one, has none. An item without a unit is priced in the material's selling unit, as there.
 */
export async function linkQuotedPrices(db: Db, companyId: string, quoted: QuotedPrice[]): Promise<PricedLine[]> {
  if (quoted.length === 0) return [];
  const limited = await db.material.findFirst({ where: { companyId, isActive: true, minSalePrice: { gt: 0 } }, select: { id: true } });
  if (!limited) return [];
  const materials = (await db.material.findMany({
    where: { companyId, isActive: true },
    select: { id: true, ids: true, name: true, externalItemName: true, description: true, unit: true, sellingUom: { select: { unit: { select: { name: true } } } } },
  })).map(({ sellingUom, ...material }) => ({ ...material, unit: sellingUom?.unit.name ?? material.unit }));
  return quoted.flatMap((line) => {
    const material = matchMaterial(line.item, materials);
    return material ? [{ materialId: material.id, unit: line.unit ?? material.unit, unitPrice: line.unitPrice }] : [];
  });
}
