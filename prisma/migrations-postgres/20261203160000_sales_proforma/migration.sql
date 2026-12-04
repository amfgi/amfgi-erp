-- Standalone sales proformas. Adds columns only. Does not update existing invoice rows.

ALTER TABLE "SalesInvoice" ALTER COLUMN "salesQueryId" DROP NOT NULL;

ALTER TABLE "SalesInvoice" ADD COLUMN "proformaNumber" TEXT;
ALTER TABLE "SalesInvoice" ADD COLUMN "includeVat" BOOLEAN;
ALTER TABLE "SalesInvoice" ADD COLUMN "notes" TEXT;
ALTER TABLE "SalesInvoice" ADD COLUMN "receivableAccountId" TEXT;
ALTER TABLE "SalesInvoice" ADD COLUMN "paymentAccountId" TEXT;
ALTER TABLE "SalesInvoice" ADD COLUMN "paymentJournalEntryId" TEXT;

CREATE UNIQUE INDEX "SalesInvoice_companyId_proformaNumber_key" ON "SalesInvoice"("companyId", "proformaNumber");
CREATE UNIQUE INDEX "SalesInvoice_paymentJournalEntryId_key" ON "SalesInvoice"("paymentJournalEntryId");
CREATE INDEX "SalesInvoice_receivableAccountId_idx" ON "SalesInvoice"("receivableAccountId");
CREATE INDEX "SalesInvoice_paymentAccountId_idx" ON "SalesInvoice"("paymentAccountId");

ALTER TABLE "SalesInvoice"
  ADD CONSTRAINT "SalesInvoice_receivableAccountId_fkey"
  FOREIGN KEY ("receivableAccountId") REFERENCES "LedgerAccount"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SalesInvoice"
  ADD CONSTRAINT "SalesInvoice_paymentAccountId_fkey"
  FOREIGN KEY ("paymentAccountId") REFERENCES "LedgerAccount"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SalesInvoice"
  ADD CONSTRAINT "SalesInvoice_paymentJournalEntryId_fkey"
  FOREIGN KEY ("paymentJournalEntryId") REFERENCES "JournalEntry"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SalesInvoiceCounter" ADD COLUMN "lastProformaNumber" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "LedgerAccount" ADD COLUMN "customerId" TEXT;

CREATE UNIQUE INDEX "LedgerAccount_companyId_customerId_key" ON "LedgerAccount"("companyId", "customerId");

ALTER TABLE "LedgerAccount"
  ADD CONSTRAINT "LedgerAccount_companyId_customerId_fkey"
  FOREIGN KEY ("companyId", "customerId") REFERENCES "Customer"("companyId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
