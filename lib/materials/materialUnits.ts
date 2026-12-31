import type { Prisma } from '@prisma/client';

import type { Material, MaterialUomDto } from '@/store/hooks';

export type UnitMaterial = Pick<Material, 'unit' | 'salePrice' | 'materialUoms' | 'buyingUomId' | 'sellingUomId'>;

/** The packing unit a material is bought or sold in. Undefined when that is its base unit. */
export function tradeUom(material: UnitMaterial, kind: 'buying' | 'selling'): MaterialUomDto | undefined {
  const id = kind === 'buying' ? material.buyingUomId : material.sellingUomId;
  return material.materialUoms?.find((row) => row.id === id && !row.isBase);
}

function unitFactor(material: UnitMaterial, unit: string): number | null {
  const typed = unit.trim().toLowerCase();
  if (!typed) return null;
  if (typed === material.unit.trim().toLowerCase()) return 1;
  return material.materialUoms?.find((row) => row.unitName.trim().toLowerCase() === typed)?.factorToBase ?? null;
}

/** The sale price, saved per selling unit, worked out for another unit of the material. Null for a unit it does not have, empty when it is under 0.01. */
export function salePriceIn(material: UnitMaterial, unit: string): string | null {
  const price = Number(material.salePrice ?? 0);
  const factor = unitFactor(material, unit);
  if (!(price > 0) || !factor) return null;
  const converted = ((price / (tradeUom(material, 'selling')?.factorToBase ?? 1)) * factor).toFixed(2);
  return Number(converted) > 0 ? converted : '';
}

/** The price of a sales row whose unit changes. Only the material's own sale price follows the unit; a price typed by hand stays. */
export function priceAfterUnitChange(material: UnitMaterial, price: string, unit: string): string {
  const next = salePriceIn(material, unit);
  if (next === null) return price;
  const units = [material.unit, ...(material.materialUoms ?? []).map((row) => row.unitName)];
  const own = units.map((name) => salePriceIn(material, name));
  const isOwn = price.trim() ? own.some((value) => value !== null && Number(value) === Number(price)) : own.includes('');
  return isOwn ? next : price;
}

/** A packing unit of a material that is not saved yet. No parent means it holds the base unit. */
export type NewPackingUnit = { unitId: string; parentUnitId?: string; factorToParent: number };

/** What is wrong with the packing units typed on a new material. Each has to hold a unit listed before it. */
export function packingUnitsProblem(baseUnitId: string | undefined, rows: NewPackingUnit[]): string | null {
  if (rows.length === 0) return null;
  if (!baseUnitId) return 'The base unit is not in Settings > Units';
  const known = new Set([baseUnitId]);
  for (const row of rows) {
    if (known.has(row.unitId)) return 'A packing unit cannot be the base unit or be listed twice';
    if (row.parentUnitId && !known.has(row.parentUnitId)) return 'A packing unit holds a unit this material does not have';
    known.add(row.unitId);
  }
  return null;
}

/** The units of a new material as they will be saved, base unit first. Their ids are the unit ids. */
export function newMaterialUoms(units: Array<{ id: string; name: string }>, baseUnit: string, rows: NewPackingUnit[]): MaterialUomDto[] {
  const name = (id: string) => units.find((unit) => unit.id === id)?.name ?? '';
  const baseId = units.find((unit) => unit.name === baseUnit)?.id ?? '';
  const list: MaterialUomDto[] = [
    { id: baseId, unitId: baseId, unitName: baseUnit, isBase: true, parentUomId: null, factorToParent: 1, factorToBase: 1 },
  ];
  for (const row of rows) {
    const parentUomId = row.parentUnitId || baseId;
    const factorToBase = row.factorToParent * (list.find((entry) => entry.id === parentUomId)?.factorToBase ?? 1);
    list.push({ id: row.unitId, unitId: row.unitId, unitName: name(row.unitId), isBase: false, parentUomId, factorToParent: row.factorToParent, factorToBase });
  }
  return list;
}

type Tx = Prisma.TransactionClient;

export async function createPackingUnits(tx: Tx, input: { companyId: string; materialId: string; rows: NewPackingUnit[] }) {
  const { companyId, materialId, rows } = input;
  for (const row of rows) {
    const parent = await tx.materialUom.findFirstOrThrow({
      where: { materialId, ...(row.parentUnitId ? { unitId: row.parentUnitId } : { isBase: true }) },
    });
    await tx.materialUom.create({
      data: { companyId, materialId, unitId: row.unitId, isBase: false, parentUomId: parent.id, factorToParent: row.factorToParent },
    });
  }
}

/** Saves the unit the material is bought and sold in. Null, or the base unit, means the base unit; undefined keeps what is saved. */
export async function saveTradeUnits(
  tx: Tx,
  materialId: string,
  choice: { buyingUnitId?: string | null; sellingUnitId?: string | null },
) {
  if (choice.buyingUnitId === undefined && choice.sellingUnitId === undefined) return;
  const uoms = await tx.materialUom.findMany({ where: { materialId }, select: { id: true, unitId: true, isBase: true } });
  const uomId = (unitId: string | null | undefined) => {
    if (!unitId) return unitId === undefined ? undefined : null;
    const row = uoms.find((entry) => entry.unitId === unitId);
    if (!row) throw new Error('The buying or selling unit is not one of this material\'s units');
    return row.isBase ? null : row.id;
  };
  await tx.material.update({
    where: { id: materialId },
    data: { buyingUomId: uomId(choice.buyingUnitId), sellingUomId: uomId(choice.sellingUnitId) },
  });
}
