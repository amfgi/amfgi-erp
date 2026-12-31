import type { Prisma, PrismaClient } from '@prisma/client';

import {
  DOCUMENT_SERIAL_CONTROLS,
  nextSerialFromHighest,
  normalizeDocumentSerialSettings,
  prefixForKind,
  startFromForKind,
  type DocumentSerialSettings,
} from './documentSerialSettings';
import {
  formatDocumentNumber,
  parseDocumentSerial,
  queryNumberKey,
  salesYearCode,
  type DocumentKind,
} from './format';

type Db = Prisma.TransactionClient | PrismaClient;

export type DocumentSerialView = {
  kind: DocumentKind | 'LPO';
  key: (typeof DOCUMENT_SERIAL_CONTROLS)[number]['key'];
  label: string;
  prefix: string;
  startFrom: number;
  latestSerial: number | null;
  latestNumber: string | null;
  nextNumber: string;
};

export async function readDocumentSerialSettings(db: Db, companyId: string): Promise<DocumentSerialSettings> {
  const company = await db.company.findUnique({
    where: { id: companyId },
    select: { documentSerialSettings: true },
  });
  return normalizeDocumentSerialSettings(company?.documentSerialSettings);
}

async function highestIssuedSerial(
  db: Db,
  companyId: string,
  kind: DocumentKind,
  prefix: string,
  year: string,
): Promise<number> {
  const tag = `${prefix}${year}-`;
  let values: string[] = [];
  if (kind === 'QR') {
    const rows = await db.salesQuery.findMany({
      where: { companyId, queryNumber: { startsWith: tag, mode: 'insensitive' } },
      select: { queryNumber: true },
    });
    values = rows.map((row) => row.queryNumber);
  } else if (kind === 'Q') {
    const rows = await db.salesQuery.findMany({
      where: { companyId, quotationNumber: { startsWith: tag, mode: 'insensitive' } },
      select: { quotationNumber: true },
    });
    values = rows.flatMap((row) => (row.quotationNumber ? [row.quotationNumber] : []));
  } else if (kind === 'PO') {
    const rows = await db.salesQuery.findMany({
      where: { companyId, poNumber: { startsWith: tag, mode: 'insensitive' } },
      select: { poNumber: true },
    });
    values = rows.flatMap((row) => (row.poNumber ? [row.poNumber] : []));
  } else {
    const rows = await db.job.findMany({
      where: { companyId, jobNumber: { startsWith: tag, mode: 'insensitive' } },
      select: { jobNumber: true },
    });
    values = rows.map((row) => row.jobNumber);
  }
  return values.reduce((max, value) => {
    const serial = parseDocumentSerial(prefix, year, value);
    return serial && serial > max ? serial : max;
  }, 0);
}

export async function highestIssuedLocalPurchaseOrderSerial(
  db: Db,
  companyId: string,
  prefix: string,
  year: string,
): Promise<number> {
  const tag = `${prefix}${year}-`;
  const rows = await db.localPurchaseOrder.findMany({
    where: { companyId, lpoNumber: { startsWith: tag, mode: 'insensitive' } },
    select: { lpoNumber: true },
  });
  return rows.reduce((max, row) => {
    const serial = parseDocumentSerial(prefix, year, row.lpoNumber ?? '');
    return serial && serial > max ? serial : max;
  }, 0);
}

async function documentNumberTaken(db: Db, companyId: string, kind: DocumentKind, number: string): Promise<boolean> {
  const key = queryNumberKey(number);
  if (kind === 'QR') {
    const row = await db.salesQuery.findFirst({ where: { companyId, queryNumberKey: key }, select: { id: true } });
    return Boolean(row);
  }
  if (kind === 'Q') {
    const row = await db.salesQuery.findFirst({
      where: { companyId, quotationNumberKey: key },
      select: { id: true },
    });
    return Boolean(row);
  }
  if (kind === 'PO') {
    const row = await db.salesQuery.findFirst({ where: { companyId, poNumberKey: key }, select: { id: true } });
    return Boolean(row);
  }
  const row = await db.job.findFirst({ where: { companyId, jobNumber: number }, select: { id: true } });
  return Boolean(row);
}

export async function assignNextDocumentNumber(
  db: Db,
  companyId: string,
  kind: DocumentKind,
  year = salesYearCode(),
): Promise<string> {
  const settings = await readDocumentSerialSettings(db, companyId);
  const prefix = prefixForKind(settings, kind);
  const highest = await highestIssuedSerial(db, companyId, kind, prefix, year);
  let serial = nextSerialFromHighest(highest, startFromForKind(settings, kind));
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const candidate = formatDocumentNumber(prefix, year, serial);
    if (!(await documentNumberTaken(db, companyId, kind, candidate))) return candidate;
    serial += 1;
  }
  throw new Error('Could not assign the next number');
}

export async function highestIssuedJournalNumber(db: Db, companyId: string): Promise<number> {
  const [counter, aggregate] = await Promise.all([
    db.journalCounter.findUnique({ where: { companyId }, select: { lastNumber: true } }),
    db.journalEntry.aggregate({ where: { companyId }, _max: { entryNumber: true } }),
  ]);
  return Math.max(counter?.lastNumber ?? 0, aggregate._max.entryNumber ?? 0);
}

export async function describeDocumentSerials(db: Db, companyId: string, year = salesYearCode()) {
  const settings = await readDocumentSerialSettings(db, companyId);
  const items: DocumentSerialView[] = [];
  for (const control of DOCUMENT_SERIAL_CONTROLS) {
    const prefix = settings.prefixes[control.key];
    const startFrom = settings[control.key];
    const highest = control.key === 'localPurchaseOrder'
      ? await highestIssuedLocalPurchaseOrderSerial(db, companyId, prefix, year)
      : await highestIssuedSerial(db, companyId, control.kind as DocumentKind, prefix, year);
    const nextSerial = nextSerialFromHighest(highest, startFrom);
    items.push({
      kind: control.kind,
      key: control.key,
      label: control.label,
      prefix,
      startFrom,
      latestSerial: highest > 0 ? highest : null,
      latestNumber: highest > 0 ? formatDocumentNumber(prefix, year, highest) : null,
      nextNumber: formatDocumentNumber(prefix, year, nextSerial),
    });
  }
  const journalHighest = await highestIssuedJournalNumber(db, companyId);
  const journalNext = nextSerialFromHighest(journalHighest, settings.journal);
  return {
    year,
    items,
    journal: {
      key: 'journal' as const,
      label: 'Journal',
      startFrom: settings.journal,
      latestSerial: journalHighest > 0 ? journalHighest : null,
      nextNumber: journalNext,
    },
  };
}
