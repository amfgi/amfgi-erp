-- Customer cheques. Adds the table only. Does not update existing rows.

CREATE TYPE "CustomerChequeStatus" AS ENUM ('PENDING', 'CLEARED', 'VOID', 'BOUNCED');

CREATE TABLE "CustomerCheque" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "invoiceId" TEXT NOT NULL,
  "chequeNumber" TEXT NOT NULL,
  "bankAccountId" TEXT NOT NULL,
  "chequeDate" DATE NOT NULL,
  "amount" DECIMAL(18,2) NOT NULL,
  "status" "CustomerChequeStatus" NOT NULL DEFAULT 'PENDING',
  "clearedOn" DATE,
  "bouncedOn" DATE,
  "clearJournalEntryId" TEXT,
  "bounceJournalEntryId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CustomerCheque_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CustomerCheque_companyId_createdAt_idx" ON "CustomerCheque"("companyId", "createdAt");
CREATE INDEX "CustomerCheque_companyId_chequeNumber_idx" ON "CustomerCheque"("companyId", "chequeNumber");
CREATE INDEX "CustomerCheque_invoiceId_idx" ON "CustomerCheque"("invoiceId");
CREATE INDEX "CustomerCheque_clearJournalEntryId_idx" ON "CustomerCheque"("clearJournalEntryId");
CREATE INDEX "CustomerCheque_bounceJournalEntryId_idx" ON "CustomerCheque"("bounceJournalEntryId");

CREATE UNIQUE INDEX "CustomerCheque_one_active_invoice"
  ON "CustomerCheque" ("invoiceId")
  WHERE "status" IN ('PENDING', 'CLEARED');

CREATE UNIQUE INDEX "CustomerCheque_active_number"
  ON "CustomerCheque" ("companyId", lower("chequeNumber"))
  WHERE "status" IN ('PENDING', 'CLEARED');

ALTER TABLE "CustomerCheque"
  ADD CONSTRAINT "CustomerCheque_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CustomerCheque"
  ADD CONSTRAINT "CustomerCheque_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "SalesInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerCheque"
  ADD CONSTRAINT "CustomerCheque_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "LedgerAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerCheque"
  ADD CONSTRAINT "CustomerCheque_clearJournalEntryId_fkey" FOREIGN KEY ("clearJournalEntryId") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerCheque"
  ADD CONSTRAINT "CustomerCheque_bounceJournalEntryId_fkey" FOREIGN KEY ("bounceJournalEntryId") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
