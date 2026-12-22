-- Deposit as a payment method, a petty cash mark on accounts, and deposits of petty cash receipts into a bank.
-- Adds only. Does not update existing rows.

ALTER TYPE "SupplierPaymentMethod" ADD VALUE IF NOT EXISTS 'DEPOSIT';
ALTER TYPE "SalesInvoiceReceiptMethod" ADD VALUE IF NOT EXISTS 'DEPOSIT';

ALTER TABLE "LedgerAccount" ADD COLUMN "isPettyCash" BOOLEAN;

CREATE TABLE "PettyCashDeposit" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "receiptId" TEXT NOT NULL,
  "cashAccountId" TEXT NOT NULL,
  "bankAccountId" TEXT NOT NULL,
  "journalEntryId" TEXT NOT NULL,
  "depositDate" DATE NOT NULL,
  "amount" DECIMAL(18,2) NOT NULL,
  "cancelledAt" TIMESTAMP(3),
  "cancelJournalEntryId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PettyCashDeposit_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PettyCashDeposit_journalEntryId_key" ON "PettyCashDeposit"("journalEntryId");
CREATE INDEX "PettyCashDeposit_companyId_createdAt_idx" ON "PettyCashDeposit"("companyId", "createdAt");
CREATE INDEX "PettyCashDeposit_receiptId_idx" ON "PettyCashDeposit"("receiptId");
CREATE INDEX "PettyCashDeposit_cancelJournalEntryId_idx" ON "PettyCashDeposit"("cancelJournalEntryId");

-- One receipt can be in the bank only once.
CREATE UNIQUE INDEX "PettyCashDeposit_one_active_receipt"
  ON "PettyCashDeposit" ("receiptId")
  WHERE "cancelledAt" IS NULL;

ALTER TABLE "PettyCashDeposit"
  ADD CONSTRAINT "PettyCashDeposit_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PettyCashDeposit"
  ADD CONSTRAINT "PettyCashDeposit_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "SalesInvoiceReceipt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PettyCashDeposit"
  ADD CONSTRAINT "PettyCashDeposit_cashAccountId_fkey" FOREIGN KEY ("cashAccountId") REFERENCES "LedgerAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PettyCashDeposit"
  ADD CONSTRAINT "PettyCashDeposit_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "LedgerAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PettyCashDeposit"
  ADD CONSTRAINT "PettyCashDeposit_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PettyCashDeposit"
  ADD CONSTRAINT "PettyCashDeposit_cancelJournalEntryId_fkey" FOREIGN KEY ("cancelJournalEntryId") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
