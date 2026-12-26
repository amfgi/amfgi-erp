import { Prisma } from '@prisma/client';

import { prisma } from '@/lib/db/prisma';
import { plainText, sanitizeRichText } from '@/lib/sales/quotationDocument';
import { termsNameKey } from '@/lib/sales/termsTemplates';

import { LpoError } from './localPurchaseOrderService';

/**
 * Terms rows saved for later on the LPO sheet, kept per company. They live with the quotation
 * section presets under a kind of their own, so they need no table of their own.
 * Only the label and value are kept: nothing on an LPO points back to them.
 */
const KIND = 'lpo-terms';
const NAME_LIMIT = 80;

export type LpoSavedTerms = { id: string; name: string; label: string; value: string };

function cleanName(name: string) {
  const trimmed = name.trim().slice(0, NAME_LIMIT);
  const nameKey = termsNameKey(trimmed);
  if (!nameKey) throw new LpoError('Enter a name');
  return { trimmed, nameKey };
}

function cleanContent(payload: unknown) {
  const record = payload && typeof payload === 'object' ? (payload as { label?: unknown; value?: unknown }) : {};
  const label = sanitizeRichText(typeof record.label === 'string' ? record.label : '').slice(0, 2000);
  const value = sanitizeRichText(typeof record.value === 'string' ? record.value : '').slice(0, 20_000);
  if (!plainText(label) && !plainText(value)) throw new LpoError('Write the label or the value before saving');
  return { label, value };
}

function alreadySaved(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

export async function listLpoSavedTerms(companyId: string): Promise<LpoSavedTerms[]> {
  const rows = await prisma.quotationSectionPreset.findMany({
    where: { companyId, kind: KIND },
    select: { id: true, name: true, content: true },
    orderBy: { name: 'asc' },
  });
  return rows.flatMap((row) => {
    try {
      return [{ id: row.id, name: row.name, ...cleanContent(row.content) }];
    } catch {
      return [];
    }
  });
}

export async function createLpoSavedTerms(companyId: string, name: string, payload: unknown): Promise<LpoSavedTerms> {
  const { trimmed, nameKey } = cleanName(name);
  const content = cleanContent(payload);
  const clash = await prisma.quotationSectionPreset.findFirst({ where: { companyId, kind: KIND, nameKey }, select: { id: true } });
  if (clash) throw new LpoError('This name is already saved');
  try {
    const row = await prisma.quotationSectionPreset.create({
      data: { companyId, kind: KIND, name: trimmed, nameKey, content },
      select: { id: true, name: true },
    });
    return { ...row, ...content };
  } catch (error) {
    if (alreadySaved(error)) throw new LpoError('This name is already saved');
    throw error;
  }
}

export async function renameLpoSavedTerms(companyId: string, id: string, name: string) {
  const { trimmed, nameKey } = cleanName(name);
  const current = await prisma.quotationSectionPreset.findFirst({ where: { id, companyId, kind: KIND }, select: { id: true } });
  if (!current) throw new LpoError('Saved terms not found', 404);
  const clash = await prisma.quotationSectionPreset.findFirst({ where: { companyId, kind: KIND, nameKey, id: { not: id } }, select: { id: true } });
  if (clash) throw new LpoError('This name is already saved');
  try {
    await prisma.quotationSectionPreset.update({ where: { id }, data: { name: trimmed, nameKey } });
    return { id, name: trimmed };
  } catch (error) {
    if (alreadySaved(error)) throw new LpoError('This name is already saved');
    throw error;
  }
}

export async function deleteLpoSavedTerms(companyId: string, id: string) {
  const deleted = await prisma.quotationSectionPreset.deleteMany({ where: { id, companyId, kind: KIND } });
  if (deleted.count < 1) throw new LpoError('Saved terms not found', 404);
  return { id };
}
