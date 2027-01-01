import { Prisma } from '@prisma/client';

import { prisma } from '@/lib/db/prisma';

import { readProformaDocument } from './proformaDocument';
import { fieldValues, labelKey, richTextLines, sectionFields, type SectionField } from './sectionFields';

export { fieldValues, labelKey, richTextLines, sectionFields, type SectionField };

/**
 * "Store data": what a custom section says on a proforma or invoice, kept per customer so it can be found
 * later (a building's name or number, a site, a unit...). Only sections added from a saved section that has
 * Store data on are kept. The text is read into label and value pairs so a value can be asked for by its label,
 * even when the section was typed as plain text.
 */

type Tx = Prisma.TransactionClient;

function documentNumber(invoice: { kind: string; invoiceNumber: string; proformaNumber: string | null }) {
  return invoice.kind === 'PROFORMA' ? invoice.proformaNumber ?? invoice.invoiceNumber : invoice.invoiceNumber;
}

/** Saved sections that have Store data on, by id. */
async function storingSections(tx: Tx, companyId: string, ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const rows = await tx.quotationSectionPreset.findMany({
    where: { companyId, id: { in: ids }, kind: { in: ['sheet', 'sheet-bottom'] } },
    select: { id: true, name: true, content: true },
  });
  return new Map(rows
    .filter((row) => (row.content as { storeData?: unknown } | null)?.storeData === true)
    .map((row) => [row.id, row.name]));
}

/**
 * Rebuilds the stored data of one proforma or invoice from its sheet. Runs inside the transaction that saves
 * the document, so the data always matches what was saved. With onlySavedId, only that saved section's data.
 */
export async function syncSectionData(tx: Tx, companyId: string, invoiceId: string, onlySavedId?: string) {
  const invoice = await tx.salesInvoice.findFirst({ where: { id: invoiceId, companyId }, select: { customerId: true, document: true } });
  await tx.salesSectionData.deleteMany({ where: { companyId, invoiceId, ...(onlySavedId ? { savedId: onlySavedId } : {}) } });
  const sheet = invoice ? readProformaDocument(invoice.document) : null;
  if (!invoice || !sheet) return;
  // Only the info table's sections keep data; the sheet's other custom sections never do.
  const sections = (sheet.infoBoxes ?? []).map((box) => ({ savedId: box.savedId, place: 'info', title: box.title, body: box.body })).filter((section): section is typeof section & { savedId: string } => Boolean(section.savedId) && (!onlySavedId || section.savedId === onlySavedId));
  const storing = await storingSections(tx, companyId, [...new Set(sections.map((section) => section.savedId))]);
  const rows = sections.flatMap((section) => {
    const name = storing.get(section.savedId);
    if (!name) return [];
    const fields = sectionFields(section.title, section.body);
    const text = richTextLines(section.body).join('\n');
    if (!fields.length && !text) return [];
    return [{
      companyId,
      invoiceId,
      customerId: invoice.customerId,
      savedId: section.savedId,
      sectionName: name,
      place: section.place,
      title: richTextLines(section.title).join(' '),
      text,
      fields,
      values: fieldValues(fields),
    }];
  });
  if (rows.length) await tx.salesSectionData.createMany({ data: rows });
}

export type SectionEvent = 'SAVE' | 'POST' | 'CORRECT' | 'STORED';

/** Adds what a document's stored sections say now to the history, with the time. Runs in the same transaction. */
export async function logSectionData(tx: Tx, companyId: string, invoiceId: string, event: SectionEvent, userId: string | null, onlySavedId?: string) {
  const rows = await tx.salesSectionData.findMany({
    where: { companyId, invoiceId, ...(onlySavedId ? { savedId: onlySavedId } : {}) },
    include: { invoice: { select: { kind: true, invoiceNumber: true, proformaNumber: true, invoiceDate: true } } },
  });
  if (!rows.length) return;
  await tx.salesSectionDataHistory.createMany({
    data: rows.map((row) => ({
      companyId,
      invoiceId,
      customerId: row.customerId,
      savedId: row.savedId,
      sectionName: row.sectionName,
      event,
      kind: row.invoice.kind,
      documentNumber: documentNumber(row.invoice),
      documentDate: row.invoice.invoiceDate,
      title: row.title,
      text: row.text,
      fields: row.fields as Prisma.InputJsonValue,
      values: row.values as Prisma.InputJsonValue,
      userId,
    })),
  });
}

/**
 * Stores what a saved section already says on saved proformas and invoices. Runs when its Store data is turned
 * on, so the sheet it was made on counts too.
 */
export async function storeSavedSection(companyId: string, savedId: string) {
  const sheets = await prisma.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "SalesInvoice"
    WHERE "companyId" = ${companyId} AND "document" @> ${JSON.stringify({ infoBoxes: [{ savedId }] })}::jsonb`;
  for (const sheet of sheets) {
    await prisma.$transaction(async (tx) => {
      await syncSectionData(tx, companyId, sheet.id, savedId);
      const logged = await tx.salesSectionDataHistory.findFirst({ where: { companyId, invoiceId: sheet.id, savedId }, select: { id: true } });
      if (!logged) await logSectionData(tx, companyId, sheet.id, 'STORED', null, savedId);
    });
  }
}

export type StoredSectionData = {
  id: string;
  sectionName: string;
  place: string;
  title: string;
  text: string;
  fields: SectionField[];
  customerId: string;
  customerName: string;
  invoiceId: string;
  kind: string;
  status: string;
  number: string;
  date: string;
  jobs: { id: string; jobNumber: string }[];
};

/**
 * Finds stored section data: by customer, by saved section, by a label's value (e.g. label "building",
 * value "tower a"), or by any text. Newest documents first. Void invoices are left out.
 */
export async function searchSectionData(companyId: string, filter: { customerId?: string; savedId?: string; label?: string; value?: string; q?: string; limit?: number }): Promise<StoredSectionData[]> {
  const where: Prisma.SalesSectionDataWhereInput = { companyId, invoice: { status: { not: 'VOID' } } };
  if (filter.customerId) where.customerId = filter.customerId;
  if (filter.savedId) where.savedId = filter.savedId;
  const key = filter.label ? labelKey(filter.label) : '';
  if (key && filter.value?.trim()) {
    // Any case: "tower a" finds "Tower A".
    const pattern = `%${filter.value.trim().replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    const matches = await prisma.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "SalesSectionData" WHERE "companyId" = ${companyId} AND "values" ->> ${key} ILIKE ${pattern} LIMIT 2000`;
    where.id = { in: matches.map((row) => row.id) };
  } else if (key) where.NOT = { values: { path: [key], equals: Prisma.AnyNull } };
  if (filter.q?.trim()) where.OR = [{ text: { contains: filter.q.trim(), mode: 'insensitive' } }, { title: { contains: filter.q.trim(), mode: 'insensitive' } }];
  const rows = await prisma.salesSectionData.findMany({
    where,
    take: Math.min(500, Math.max(1, filter.limit ?? 100)),
    orderBy: [{ invoice: { invoiceDate: 'desc' } }, { createdAt: 'desc' }],
    select: {
      id: true,
      sectionName: true,
      place: true,
      title: true,
      text: true,
      fields: true,
      customerId: true,
      customer: { select: { name: true } },
      invoice: {
        select: {
          id: true,
          kind: true,
          status: true,
          invoiceNumber: true,
          proformaNumber: true,
          invoiceDate: true,
          jobs: { orderBy: { sortOrder: 'asc' }, select: { job: { select: { id: true, jobNumber: true } } } },
        },
      },
    },
  });
  return rows.map((row) => ({
    id: row.id,
    sectionName: row.sectionName,
    place: row.place,
    title: row.title,
    text: row.text,
    fields: Array.isArray(row.fields) ? (row.fields as SectionField[]) : [],
    customerId: row.customerId,
    customerName: row.customer.name,
    invoiceId: row.invoice.id,
    kind: row.invoice.kind,
    status: row.invoice.status,
    number: documentNumber(row.invoice),
    date: row.invoice.invoiceDate.toISOString().slice(0, 10),
    jobs: row.invoice.jobs.map((entry) => entry.job),
  }));
}
