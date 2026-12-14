-- Customer invoice receipts. Adds the table and a cheque link. Does not update existing rows.

CREATE TYPE "SalesInvoiceReceiptMethod" AS ENUM ('CASH', 'CHEQUE');

CREATE TABLE "SalesInvoiceReceipt" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "invoiceId" TEXT NOT NULL,
  "journalEntryId" TEXT NOT NULL,
  "receiptDate" DATE NOT NULL,
  "amount" DECIMAL(18,2) NOT NULL,
  "method" "SalesInvoiceReceiptMethod" NOT NULL,
  "cashAccountId" TEXT,
  "voidedAt" TIMESTAMP(3),
  "voidJournalEntryId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SalesInvoiceReceipt_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SalesInvoiceReceipt_journalEntryId_key" ON "SalesInvoiceReceipt"("journalEntryId");
CREATE INDEX "SalesInvoiceReceipt_companyId_invoiceId_idx" ON "SalesInvoiceReceipt"("companyId", "invoiceId");
CREATE INDEX "SalesInvoiceReceipt_voidJournalEntryId_idx" ON "SalesInvoiceReceipt"("voidJournalEntryId");

ALTER TABLE "SalesInvoiceReceipt"
  ADD CONSTRAINT "SalesInvoiceReceipt_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SalesInvoiceReceipt"
  ADD CONSTRAINT "SalesInvoiceReceipt_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "SalesInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SalesInvoiceReceipt"
  ADD CONSTRAINT "SalesInvoiceReceipt_cashAccountId_fkey" FOREIGN KEY ("cashAccountId") REFERENCES "LedgerAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SalesInvoiceReceipt"
  ADD CONSTRAINT "SalesInvoiceReceipt_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SalesInvoiceReceipt"
  ADD CONSTRAINT "SalesInvoiceReceipt_voidJournalEntryId_fkey" FOREIGN KEY ("voidJournalEntryId") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CustomerCheque" ADD COLUMN "receiptId" TEXT;

CREATE UNIQUE INDEX "CustomerCheque_receiptId_key" ON "CustomerCheque"("receiptId");

ALTER TABLE "CustomerCheque"
  ADD CONSTRAINT "CustomerCheque_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "SalesInvoiceReceipt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

DROP INDEX "CustomerCheque_one_active_invoice";
