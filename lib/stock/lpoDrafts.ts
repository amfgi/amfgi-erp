import { Prisma } from '@prisma/client';
import { z } from 'zod';

import { readVatHundredths } from '@/lib/accounting/companyVat';
import { prisma } from '@/lib/db/prisma';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';
import { companyCurrency } from '@/lib/money/companyCurrency';
import { FALLBACK_CURRENCY } from '@/lib/money/currencies';
import { defaultDocumentCurrency } from '@/lib/money/documentCurrency';
import { loadMaterialSupplierLogs } from '@/lib/stock/loadMaterialSupplierLog';
import { LpoError, lpoCompany, slicesInLpoUom } from '@/lib/stock/localPurchaseOrderService';
import { summarizeLpoLines } from '@/lib/stock/lpoBalance';
import { emptyLpoDocument, readLpoDocument, supplierBox, syncLpoWords, withLpoCurrency } from '@/lib/stock/lpoDocument';
import { addItemsToSheet, draftLines, type LpoDraftItem } from '@/lib/stock/lpoDraftSheet';
import type { LpoSupplierOption, MaterialOrderStatus } from '@/lib/stock/lpoOrderList';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';
import { computeFactorToBase } from '@/lib/utils/materialUom';

export const LpoDraftsSchema = z.object({
  groups: z.array(z.object({
    supplierId: z.string().min(1),
    /** Adds to this draft instead of making a new one. */
    draftId: z.string().min(1).nullish(),
    items: z.array(z.object({
      materialId: z.string().min(1),
      quantityUomId: z.string().nullish(),
      quantity: z.number().finite().positive().nullish(),
      /** In the default currency, per unit of quantityUomId. */
      unitPrice: z.number().finite().min(0).nullish(),
    })).min(1).max(200),
  })).min(1).max(50),
});

export type LpoDraftsInput = z.infer<typeof LpoDraftsSchema>;

/** Makes one draft LPO for each supplier, or adds to a draft that supplier has. All of them are saved, or none. */
export async function createLpoDrafts(companyId: string, input: LpoDraftsInput) {
  const materialIds = [...new Set(input.groups.flatMap((group) => group.items.map((item) => item.materialId)))];
  // Read before the transaction: the live server has one database connection, and the transaction holds it.
  const company = await prisma.company.findUniqueOrThrow({
    where: { id: companyId },
    select: { id: true, name: true, address: true, phone: true, email: true, letterheadUrl: true, operationalSettings: true },
  });
  const suppliers = await prisma.supplier.findMany({ where: { companyId, id: { in: input.groups.map((group) => group.supplierId) } } });
  const materials = await prisma.material.findMany({
    where: { companyId, isActive: true, id: { in: materialIds } },
    include: { materialUoms: { include: { unit: { select: { name: true } } } } },
  });
  const draftIds = input.groups.flatMap((group) => group.draftId ?? []);
  if (new Set(draftIds).size !== draftIds.length) throw new LpoError('Two suppliers cannot use the same draft');
  const drafts = await prisma.localPurchaseOrder.findMany({ where: { companyId, isDraft: true, id: { in: draftIds } } });
  const currency = await companyCurrency(prisma, companyId);
  const vatHundredths = await readVatHundredths(prisma, companyId);

  const sheets = input.groups.map((group) => {
    const supplier = suppliers.find((row) => row.id === group.supplierId);
    if (!supplier || !supplier.isActive) throw new LpoError('Choose a supplier for each item');
    const items = group.items.map((item): LpoDraftItem => {
      const material = materials.find((row) => row.id === item.materialId);
      if (!material) throw new LpoError('A material is no longer active. Refresh the page and choose again.');
      const uom = item.quantityUomId ? material.materialUoms.find((row) => row.id === item.quantityUomId) : null;
      if (uom === undefined) throw new LpoError(`${material.name}: this unit was removed. Refresh the page and choose again.`);
      return {
        materialId: material.id,
        name: material.name,
        quantityUomId: uom?.id ?? '',
        unit: uom?.unit.name ?? material.unit,
        quantity: item.quantity ?? null,
        unitPrice: item.unitPrice ?? null,
        warehouseId: material.warehouseId,
      };
    });
    if (new Set(items.map((item) => item.materialId)).size !== items.length) throw new LpoError('The same material is listed twice for one supplier');

    const draft = group.draftId ? drafts.find((row) => row.id === group.draftId) : null;
    if (group.draftId && (!draft || draft.supplierId !== supplier.id)) {
      throw new LpoError(`The draft for ${supplier.name} was submitted or changed. Refresh the page and choose again.`, 409);
    }
    const blank = () => {
      const sheet = emptyLpoDocument({ date: dubaiTodayYmd(), company: lpoCompany(company) });
      // As on a new sheet in the editor: AED needs no currency on the sheet.
      return {
        ...(currency === FALLBACK_CURRENCY ? sheet : withLpoCurrency(sheet, defaultDocumentCurrency(currency))),
        supplier: supplierBox(supplier),
      };
    };
    const result = addItemsToSheet((draft && readLpoDocument(draft.document)) || blank(), items);
    if ('problem' in result) throw new LpoError(result.problem);
    const document = readLpoDocument(syncLpoWords(result.document, vatHundredths));
    if (!document) throw new LpoError('The LPO sheet could not be made');
    return { supplier, draft, document };
  });

  const ids = await prisma.$transaction(async (tx) => {
    const saved: string[] = [];
    for (const { supplier, draft, document } of sheets) {
      const json = document as unknown as Prisma.InputJsonValue;
      if (draft) {
        const updated = await tx.localPurchaseOrder.updateMany({
          where: { id: draft.id, companyId, isDraft: true, updatedAt: draft.updatedAt },
          data: { document: json },
        });
        if (updated.count === 0) throw new LpoError(`The draft for ${supplier.name} was just changed by someone else. Try again.`, 409);
        saved.push(draft.id);
        continue;
      }
      const created = await tx.localPurchaseOrder.create({
        data: { companyId, isDraft: true, supplierId: supplier.id, orderDate: new Date(document.date), includeTax: document.includeVat, document: json },
        select: { id: true },
      });
      saved.push(created.id);
    }
    return saved;
  });
  return { ids, created: sheets.filter((sheet) => !sheet.draft).length, updated: sheets.filter((sheet) => sheet.draft).length };
}

/** What is on its way for each material: open LPOs (submitted, goods still due) and the drafts it is on. */
export async function loadMaterialOrderStatus(companyId: string): Promise<MaterialOrderStatus> {
  const orders = await prisma.localPurchaseOrder.findMany({
    where: { companyId, isDraft: false },
    select: { id: true, lpoNumber: true, lines: { select: { materialId: true, quantity: true, quantityUomId: true } } },
    orderBy: [{ orderDate: 'desc' }],
  });
  const { received } = await slicesInLpoUom(companyId);
  const uomIds = [...new Set(orders.flatMap((order) => order.lines.map((line) => line.materialId)))];
  const uoms = await prisma.materialUom.findMany({ where: { companyId, materialId: { in: uomIds } } });
  const uomById = new Map(uoms.map((uom) => [uom.id, uom]));
  const onOrder: MaterialOrderStatus['onOrder'] = {};
  for (const order of orders) {
    const summary = summarizeLpoLines(
      order.lines.map((line) => ({ materialId: line.materialId, orderedQty: decimalToNumberOrZero(line.quantity) })),
      received.get(order.id) ?? [],
    );
    if (summary.filled) continue;
    summary.lines.forEach((balance, index) => {
      if (balance.openQty <= 0) return;
      const uomId = order.lines[index].quantityUomId;
      const factor = uomId && uomById.has(uomId) ? computeFactorToBase(uomId, uomById) : 1;
      const entry = (onOrder[balance.materialId] ??= { quantity: 0, lpoNumbers: [] });
      entry.quantity = Number((entry.quantity + balance.openQty * factor).toFixed(3));
      entry.lpoNumbers.push(order.lpoNumber ?? '');
    });
  }
  const drafts = await prisma.localPurchaseOrder.findMany({
    where: { companyId, isDraft: true },
    select: { id: true, supplierId: true, createdAt: true, document: true },
    orderBy: { createdAt: 'desc' },
  });
  return {
    onOrder,
    drafts: drafts.map((draft) => ({
      id: draft.id,
      supplierId: draft.supplierId,
      createdAt: draft.createdAt.toISOString(),
      materialIds: draftLines(readLpoDocument(draft.document)).map((line) => line.materialId),
    })),
  };
}

/** The suppliers each material was bought from, latest first, by the last goods receipt or submitted LPO, whichever is later. */
export async function loadLpoSupplierOptions(companyId: string, materialIds: string[]): Promise<Record<string, LpoSupplierOption[]>> {
  const logs = await loadMaterialSupplierLogs(companyId, materialIds);
  const uoms = await prisma.materialUom.findMany({
    where: { companyId, materialId: { in: materialIds } },
    include: { unit: { select: { name: true } } },
  });
  const uomById = new Map(uoms.map((uom) => [uom.id, uom]));
  const ordered = await prisma.localPurchaseOrderLine.findMany({
    where: { companyId, materialId: { in: materialIds }, localPurchaseOrder: { isDraft: false } },
    select: {
      materialId: true,
      quantity: true,
      quantityUomId: true,
      unitCost: true,
      material: { select: { unit: true } },
      quantityUom: { select: { unit: { select: { name: true } } } },
      localPurchaseOrder: { select: { orderDate: true, supplierId: true, supplier: { select: { name: true } } } },
    },
    orderBy: { localPurchaseOrder: { orderDate: 'desc' } },
  });
  const options: Record<string, LpoSupplierOption[]> = {};
  for (const materialId of materialIds) {
    const list: LpoSupplierOption[] = [];
    for (const supplier of logs.get(materialId) ?? []) {
      if (!supplier.supplierId) continue;
      const uom = supplier.lastUnit ? uoms.find((row) => row.materialId === materialId && row.unit.name === supplier.lastUnit) : undefined;
      list.push({
        supplierId: supplier.supplierId,
        supplierName: supplier.supplierName,
        lastAt: supplier.lastSuppliedAt,
        lastQuantity: supplier.lastQuantity,
        lastUnit: supplier.lastUnit,
        lastPrice: supplier.lastPrice,
        basePrice: supplier.lastPrice / (uom ? computeFactorToBase(uom.id, uomById) : 1),
      });
    }
    for (const line of ordered) {
      const { supplierId, supplier, orderDate } = line.localPurchaseOrder;
      if (line.materialId !== materialId) continue;
      const known = list.findIndex((row) => row.supplierId === supplierId);
      const lastAt = orderDate.toISOString();
      if (known >= 0) {
        // Lines come latest first, so only an LPO after the last receipt can change what is known.
        if (list[known].lastAt >= lastAt) continue;
        list.splice(known, 1);
      }
      const price = decimalToNumberOrZero(line.unitCost);
      const factor = line.quantityUomId && uomById.has(line.quantityUomId) ? computeFactorToBase(line.quantityUomId, uomById) : 1;
      list.push({
        supplierId,
        supplierName: supplier.name,
        lastAt,
        lastQuantity: decimalToNumberOrZero(line.quantity),
        lastUnit: line.quantityUom?.unit.name ?? line.material.unit,
        lastPrice: price,
        basePrice: price / factor,
      });
    }
    options[materialId] = list.sort((left, right) => right.lastAt.localeCompare(left.lastAt));
  }
  const supplierIds = [...new Set(Object.values(options).flatMap((list) => list.map((row) => row.supplierId)))];
  const active = new Set((await prisma.supplier.findMany({
    where: { companyId, isActive: true, id: { in: supplierIds } },
    select: { id: true },
  })).map((supplier) => supplier.id));
  return Object.fromEntries(Object.entries(options).map(([id, list]) => [id, list.filter((row) => active.has(row.supplierId))]));
}
