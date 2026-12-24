export type CustomerDeleteFacts = {
  source: string;
  jobCount: number;
  salesRecordCount: number;
  invoiceCount: number;
  ledgerCount: number;
  journalLineCount: number;
};

export type CustomerDeleteDecision = {
  source: string;
  canDelete: boolean;
  canHardDelete: boolean;
  canDeactivate: boolean;
  deleteBlockedReason?: 'synced_from_party_api';
  message: string;
};

const SYNC_MESSAGE =
  'This customer came from the party API. It cannot be deleted here; edit the record and deactivate it if needed.';

function linkPhrase(count: number, singular: string, plural: string): string | null {
  if (count <= 0) return null;
  return `${count} ${count === 1 ? singular : plural}`;
}

export function customerDeleteDecision(facts: CustomerDeleteFacts): CustomerDeleteDecision {
  if (facts.source === 'PARTY_API_SYNC') {
    return {
      source: facts.source,
      canDelete: false,
      canHardDelete: false,
      canDeactivate: false,
      deleteBlockedReason: 'synced_from_party_api',
      message: SYNC_MESSAGE,
    };
  }

  const links = [
    linkPhrase(facts.jobCount, 'job', 'jobs'),
    linkPhrase(facts.salesRecordCount, 'query or quotation', 'queries or quotations'),
    linkPhrase(facts.invoiceCount, 'proforma or invoice', 'proformas or invoices'),
    linkPhrase(facts.ledgerCount, 'receivable ledger', 'receivable ledgers'),
    linkPhrase(facts.journalLineCount, 'journal line', 'journal lines'),
  ].filter((part): part is string => Boolean(part));

  if (links.length === 0) {
    return {
      source: facts.source,
      canDelete: true,
      canHardDelete: true,
      canDeactivate: false,
      message: 'This customer is not linked to jobs, sales, invoices, a receivable ledger, or journal entries and will be permanently deleted.',
    };
  }

  return {
    source: facts.source,
    canDelete: true,
    canHardDelete: false,
    canDeactivate: true,
    message: `This customer will be marked inactive instead of being removed because it is linked to ${links.join(', ')}.`,
  };
}
