import { Prisma } from '@prisma/client';

import { prisma } from '@/lib/db/prisma';

import { plainText, sanitizeRichText } from './quotationDocument';
import { storeSavedSection } from './sectionData';
import { SalesError } from './service';
import { termsNameKey } from './termsTemplates';

/**
 * Saved sections for the proforma and invoice sheets, kept per company. They are a list of their own,
 * apart from the quotation's: stored with the quotation section presets under their own kind.
 */
/** Info boxes (above the items) and sections below the totals are two lists, each with its own names. */
export type SheetSectionPlace = 'info' | 'bottom';
const KIND_OF: Record<SheetSectionPlace, string> = { info: 'sheet', bottom: 'sheet-bottom' };
const KINDS = Object.values(KIND_OF);
const placeOf = (kind: string): SheetSectionPlace => (kind === KIND_OF.bottom ? 'bottom' : 'info');
const NAME_LIMIT = 80;

/** storeData: what this section says on each proforma or invoice is kept as data per customer (see sectionData.ts). */
export type SheetSection = { id: string; name: string; title: string; body: string; place: SheetSectionPlace; storeData: boolean };

function cleanName(name: string) {
  const trimmed = name.trim().slice(0, NAME_LIMIT);
  const nameKey = termsNameKey(trimmed);
  if (!nameKey) throw new SalesError('Enter a name');
  return { trimmed, nameKey };
}

function cleanContent(payload: unknown) {
  const record = payload && typeof payload === 'object' ? (payload as { title?: unknown; body?: unknown }) : {};
  const title = sanitizeRichText(typeof record.title === 'string' ? record.title : '').slice(0, 5000);
  const body = sanitizeRichText(typeof record.body === 'string' ? record.body : '').slice(0, 100_000);
  if (!plainText(title) && !plainText(body) && !/<img\b/i.test(`${title}${body}`)) throw new SalesError('Write something in the section before saving');
  return { title, body };
}

const storesData = (content: unknown) => (content as { storeData?: unknown } | null)?.storeData === true;

function alreadySaved(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

export async function listSheetSections(companyId: string): Promise<SheetSection[]> {
  const rows = await prisma.quotationSectionPreset.findMany({
    where: { companyId, kind: { in: KINDS } },
    select: { id: true, name: true, kind: true, content: true },
    orderBy: { name: 'asc' },
  });
  return rows.flatMap((row) => {
    try {
      return [{ id: row.id, name: row.name, place: placeOf(row.kind), ...cleanContent(row.content), storeData: storesData(row.content) }];
    } catch {
      return [];
    }
  });
}

export async function createSheetSection(companyId: string, name: string, payload: unknown) {
  const { trimmed, nameKey } = cleanName(name);
  const content = cleanContent(payload);
  const place: SheetSectionPlace = (payload as { place?: unknown } | null)?.place === 'bottom' ? 'bottom' : 'info';
  const kind = KIND_OF[place];
  const clash = await prisma.quotationSectionPreset.findFirst({ where: { companyId, kind, nameKey }, select: { id: true } });
  if (clash) throw new SalesError('This name is already saved');
  try {
    const row = await prisma.quotationSectionPreset.create({
      data: { companyId, kind, name: trimmed, nameKey, content },
      select: { id: true, name: true },
    });
    return { ...row, place, ...content, storeData: false };
  } catch (error) {
    if (alreadySaved(error)) throw new SalesError('This name is already saved');
    throw error;
  }
}

export async function renameSheetSection(companyId: string, id: string, name: string) {
  const { trimmed, nameKey } = cleanName(name);
  const current = await prisma.quotationSectionPreset.findFirst({ where: { id, companyId, kind: { in: KINDS } }, select: { id: true, kind: true } });
  if (!current) throw new SalesError('Saved section not found', 404);
  const clash = await prisma.quotationSectionPreset.findFirst({ where: { companyId, kind: current.kind, nameKey, id: { not: id } }, select: { id: true } });
  if (clash) throw new SalesError('This name is already saved');
  try {
    await prisma.quotationSectionPreset.update({ where: { id }, data: { name: trimmed, nameKey } });
    return { id, name: trimmed };
  } catch (error) {
    if (alreadySaved(error)) throw new SalesError('This name is already saved');
    throw error;
  }
}

/** Turns Store data on or off. Off by default. On also stores what sheets saved before already say in this section. */
export async function setSheetSectionStoreData(companyId: string, id: string, storeData: boolean) {
  const current = await prisma.quotationSectionPreset.findFirst({ where: { id, companyId, kind: { in: KINDS } }, select: { id: true, content: true } });
  if (!current) throw new SalesError('Saved section not found', 404);
  const content = { ...(current.content && typeof current.content === 'object' ? (current.content as Record<string, unknown>) : {}) };
  if (storeData) content.storeData = true;
  else delete content.storeData;
  await prisma.quotationSectionPreset.update({ where: { id }, data: { content: content as Prisma.InputJsonValue } });
  if (storeData) await storeSavedSection(companyId, id);
  return { id, storeData };
}

export async function deleteSheetSection(companyId: string, id: string) {
  const deleted = await prisma.quotationSectionPreset.deleteMany({ where: { id, companyId, kind: { in: KINDS } } });
  if (deleted.count < 1) throw new SalesError('Saved section not found', 404);
  return { id };
}
