export type SupplierDeleteFacts = {
  source: string;
  batchCount: number;
  orderCount: number;
  billCount: number;
  ledgerCount: number;
  journalLineCount: number;
  deliveryNoteCount: number;
};

export type SupplierDeleteDecision = {
  source: string;
  canDelete: boolean;
  canHardDelete: boolean;
  canDeactivate: boolean;
  deleteBlockedReason?: 'synced_from_party_api';
  linkedBatchesCount: number;
  message: string;
};

const SYNC_MESSAGE =
  'This supplier came from the party API. It cannot be deleted here; edit the record and deactivate it if needed.';

function linkPhrase(count: number, singular: string, plural: string): string | null {
  if (count <= 0) return null;
  return `${count} ${count === 1 ? singular : plural}`;
}

export function supplierDeleteDecision(facts: SupplierDeleteFacts): SupplierDeleteDecision {
  const linkedBatchesCount = facts.batchCount;
  if (facts.source === 'PARTY_API_SYNC') {
    return {
      source: facts.source,
      canDelete: false,
      canHardDelete: false,
      canDeactivate: false,
      deleteBlockedReason: 'synced_from_party_api',
      linkedBatchesCount,
      message: SYNC_MESSAGE,
    };
  }

  const links = [
    linkPhrase(facts.ledgerCount, 'payable ledger', 'payable ledgers'),
    linkPhrase(facts.journalLineCount, 'journal line', 'journal lines'),
    linkPhrase(facts.orderCount, 'purchase order', 'purchase orders'),
    linkPhrase(facts.billCount, 'bill', 'bills'),
    linkPhrase(facts.batchCount, 'stock batch', 'stock batches'),
    linkPhrase(facts.deliveryNoteCount, 'delivery note', 'delivery notes'),
  ].filter((part): part is string => Boolean(part));

  if (links.length === 0) {
    return {
      source: facts.source,
      canDelete: true,
      canHardDelete: true,
      canDeactivate: false,
      linkedBatchesCount,
      message:
        'This supplier is not linked to stock, orders, bills, a payable ledger, journal entries, or delivery notes and will be permanently deleted.',
    };
  }

  return {
    source: facts.source,
    canDelete: true,
    canHardDelete: false,
    canDeactivate: true,
    linkedBatchesCount,
    message: `This supplier will be marked inactive instead of being removed because it is linked to ${links.join(', ')}.`,
  };
}
