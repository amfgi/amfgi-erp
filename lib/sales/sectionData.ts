import { Prisma } from '@prisma/client';

import { prisma } from '@/lib/db/prisma';

import { readProformaDocument } from './proformaDocument';

/**
 * "Store data": what a custom section says on a proforma or invoice, kept per customer so it can be found
 * later (a building's name or number, a site, a unit...). Only sections added from a saved section that has
 * Store data on are kept. The text is read into label and value pairs so a value can be asked for by its label,
 * even when the section was typed as plain text.
 */

type Tx = Prisma.TransactionClient;

export type SectionField = { label: string; value: string };

const SEPARATOR = /^\s*([^:：=\t]{1,60}?)\s*(?::|：|=|\t|\s[-–—]\s)\s*(.+)$/;

const ENTITIES: Record<string, string> = { nbsp: ' ', '#160': ' ', lt: '<', gt: '>', quot: '"', '#39': "'", amp: '&' };

function decode(value: string) {
  return value.replace(/&(nbsp|#160|lt|gt|quot|#39|amp);/gi, (whole, name: string) => ENTITIES[name.toLowerCase()] ?? whole);
}

/** Rich text to plain lines: a line per paragraph or line break, table cells split by a tab. */
export function richTextLines(html: string | null | undefined): string[] {
  const text = decode(String(html ?? '')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/\s*(p|div|li|tr|h[1-6]|blockquote)\s*>/gi, '\n')
    .replace(/<\/\s*t[dh]\s*>/gi, '\t')
    .replace(/<[^>]*>/g, ''));
  return text
    .split('\n')
    .map((line) => line.replace(/\t+$/g, '').replace(/[ \u00a0]+/g, ' ').trim())
    .filter(Boolean);
}

/** The key a label is kept under: lowercase words, so "Building No." and "building no" match. */
export function labelKey(label: string) {
  return label.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 60);
}

/**
 * Reads label and value pairs from a section. "Label: value", "Label = value", "Label - value" and two-cell
 * table rows are pairs. A section whose lines have no labels is one pair: its title and its text, so a section
 * titled "Building" with "Tower A" under it gives building = Tower A.
 */
export function sectionFields(title: string, body: string): SectionField[] {
  const heading = richTextLines(title).join(' ');
  const lines = richTextLines(body);
  const fields: SectionField[] = [];
  const loose: string[] = [];
  for (const line of lines) {
    const match = line.match(SEPARATOR);
    if (match && match[1].trim() && match[2].trim()) fields.push({ label: match[1].trim(), value: match[2].replace(/\t/g, ' ').trim() });
    else loose.push(line.replace(/\t/g, ' '));
  }
  if (heading && loose.length) fields.unshift({ label: heading, value: loose.join('\n') });
  else if (!heading && loose.length && !fields.length) fields.push({ label: '', value: loose.join('\n') });
  return fields.map((field) => ({ label: field.label.slice(0, 200), value: field.value.slice(0, 5000) }));
}

/** The pairs keyed by label for JSON queries. A label used twice keeps every value, joined by a new line. */
export function fieldValues(fields: SectionField[]): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of fields) {
    const key = labelKey(field.label);
    if (!key) continue;
    values[key] = values[key] ? `${values[key]}\n${field.value}` : field.value;
  }
  return values;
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
 * the document, so the data always matches what was saved.
 */
export async function syncSectionData(tx: Tx, companyId: string, invoiceId: string) {
  const invoice = await tx.salesInvoice.findFirst({ where: { id: invoiceId, companyId }, select: { customerId: true, document: true } });
  await tx.salesSectionData.deleteMany({ where: { companyId, invoiceId } });
  const sheet = invoice ? readProformaDocument(invoice.document) : null;
  if (!invoice || !sheet) return;
  // Only the info table's sections keep data; the sheet's other custom sections never do.
  const sections = (sheet.infoBoxes ?? []).map((box) => ({ savedId: box.savedId, place: 'info', title: box.title, body: box.body })).filter((section): section is typeof section & { savedId: string } => Boolean(section.savedId));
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
    number: row.invoice.kind === 'PROFORMA' ? row.invoice.proformaNumber ?? row.invoice.invoiceNumber : row.invoice.invoiceNumber,
    date: row.invoice.invoiceDate.toISOString().slice(0, 10),
    jobs: row.invoice.jobs.map((entry) => entry.job),
  }));
}
