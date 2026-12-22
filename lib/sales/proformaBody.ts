import type { ProformaDeductionInput, ProformaLineInput } from '@/lib/sales/invoiceService';

function has(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

/** One line from a proforma or invoice body. Unit and percent are optional, so the older form keeps working. */
export function readProformaLine(line: unknown): ProformaLineInput {
  const row = line && typeof line === 'object' ? line as Record<string, unknown> : {};
  return {
    item: typeof row.item === 'string' ? row.item : '',
    description: typeof row.description === 'string' ? row.description : null,
    quantity: Number(row.quantity),
    unitPrice: Number(row.unitPrice),
    unit: typeof row.unit === 'string' ? row.unit : null,
    percent: row.percent == null || row.percent === '' ? undefined : Number(row.percent),
  };
}

/**
 * Job, LPO, payment received rows and the sheet layout. A key left out of the body stays undefined,
 * so an update keeps what is saved; null (or an empty list) clears it.
 */
export function readProformaExtras(record: Record<string, unknown>) {
  const extras: {
    jobId?: string | null;
    jobIds?: string[];
    lpoNumber?: string | null;
    deductions?: ProformaDeductionInput[];
    document?: unknown;
  } = {};
  if (has(record, 'jobId')) extras.jobId = typeof record.jobId === 'string' ? record.jobId : null;
  if (has(record, 'jobIds')) {
    extras.jobIds = Array.isArray(record.jobIds) ? record.jobIds.filter((id): id is string => typeof id === 'string') : [];
  }
  if (has(record, 'lpoNumber')) extras.lpoNumber = typeof record.lpoNumber === 'string' ? record.lpoNumber : null;
  if (has(record, 'deductions')) {
    const rows = Array.isArray(record.deductions) ? record.deductions : [];
    extras.deductions = rows.map((value) => {
      const row = value && typeof value === 'object' ? value as Record<string, unknown> : {};
      return {
        label: typeof row.label === 'string' ? row.label : '',
        amount: row.amount == null || row.amount === '' ? 0 : Number(row.amount),
      };
    });
  }
  if (has(record, 'document')) extras.document = record.document;
  return extras;
}
