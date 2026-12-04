-- Supplier ledgers, vendor bills, payments, and cheques.
-- Adds columns and tables only. Does not update existing rows.

ALTER TABLE "LedgerAccount" ADD COLUMN "supplierId" TEXT;

CREATE UNIQUE INDEX "LedgerAccount_companyId_supplierId_key" ON "LedgerAccount"("companyId", "supplierId");

ALTER TABLE "LedgerAccount"
  ADD CONSTRAINT "LedgerAccount_companyId_supplierId_fkey"
  FOREIGN KEY ("companyId", "supplierId") REFERENCES "Supplier"("companyId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TYPE "SupplierPaymentMethod" AS ENUM ('CASH', 'CHEQUE');
CREATE TYPE "SupplierChequeStatus" AS ENUM ('PENDING', 'CLEARED', 'VOID');

CREATE TABLE "SupplierBill" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "receiptNumber" TEXT NOT NULL,
  "supplierId" TEXT NOT NULL,
  "payableAccountId" TEXT NOT NULL,
  "journalEntryId" TEXT NOT NULL,
  "billDate" DATE NOT NULL,
  "subtotal" DECIMAL(18,2) NOT NULL,
  "taxAmount" DECIMAL(18,2) NOT NULL,
  "total" DECIMAL(18,2) NOT NULL,
  "supplierInvoiceNumber" TEXT,
  "voidedAt" TIMESTAMP(3),
  "voidJournalEntryId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SupplierBill_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SupplierBill_journalEntryId_key" ON "SupplierBill"("journalEntryId");
CREATE INDEX "SupplierBill_companyId_receiptNumber_idx" ON "SupplierBill"("companyId", "receiptNumber");
CREATE INDEX "SupplierBill_companyId_supplierId_idx" ON "SupplierBill"("companyId", "supplierId");
CREATE INDEX "SupplierBill_voidJournalEntryId_idx" ON "SupplierBill"("voidJournalEntryId");
CREATE UNIQUE INDEX "SupplierBill_company_receipt_active_key"
  ON "SupplierBill"("companyId", "receiptNumber")
  WHERE "voidedAt" IS NULL;

ALTER TABLE "SupplierBill"
  ADD CONSTRAINT "SupplierBill_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SupplierBill"
  ADD CONSTRAINT "SupplierBill_companyId_supplierId_fkey" FOREIGN KEY ("companyId", "supplierId") REFERENCES "Supplier"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupplierBill"
  ADD CONSTRAINT "SupplierBill_payableAccountId_fkey" FOREIGN KEY ("payableAccountId") REFERENCES "LedgerAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupplierBill"
  ADD CONSTRAINT "SupplierBill_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupplierBill"
  ADD CONSTRAINT "SupplierBill_voidJournalEntryId_fkey" FOREIGN KEY ("voidJournalEntryId") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "SupplierPayment" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "billId" TEXT NOT NULL,
  "journalEntryId" TEXT NOT NULL,
  "paymentDate" DATE NOT NULL,
  "amount" DECIMAL(18,2) NOT NULL,
  "method" "SupplierPaymentMethod" NOT NULL,
  "cashAccountId" TEXT,
  "voidedAt" TIMESTAMP(3),
  "voidJournalEntryId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SupplierPayment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SupplierPayment_journalEntryId_key" ON "SupplierPayment"("journalEntryId");
CREATE INDEX "SupplierPayment_companyId_billId_idx" ON "SupplierPayment"("companyId", "billId");
CREATE INDEX "SupplierPayment_voidJournalEntryId_idx" ON "SupplierPayment"("voidJournalEntryId");

ALTER TABLE "SupplierPayment"
  ADD CONSTRAINT "SupplierPayment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SupplierPayment"
  ADD CONSTRAINT "SupplierPayment_billId_fkey" FOREIGN KEY ("billId") REFERENCES "SupplierBill"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupplierPayment"
  ADD CONSTRAINT "SupplierPayment_cashAccountId_fkey" FOREIGN KEY ("cashAccountId") REFERENCES "LedgerAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupplierPayment"
  ADD CONSTRAINT "SupplierPayment_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupplierPayment"
  ADD CONSTRAINT "SupplierPayment_voidJournalEntryId_fkey" FOREIGN KEY ("voidJournalEntryId") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "SupplierCheque" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "paymentId" TEXT NOT NULL,
  "chequeNumber" TEXT NOT NULL,
  "bankAccountId" TEXT NOT NULL,
  "chequeDate" DATE NOT NULL,
  "amount" DECIMAL(18,2) NOT NULL,
  "status" "SupplierChequeStatus" NOT NULL DEFAULT 'PENDING',
  "clearedOn" DATE,
  "clearJournalEntryId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SupplierCheque_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SupplierCheque_paymentId_key" ON "SupplierCheque"("paymentId");
CREATE INDEX "SupplierCheque_companyId_createdAt_idx" ON "SupplierCheque"("companyId", "createdAt");
CREATE INDEX "SupplierCheque_companyId_chequeNumber_idx" ON "SupplierCheque"("companyId", "chequeNumber");
CREATE INDEX "SupplierCheque_clearJournalEntryId_idx" ON "SupplierCheque"("clearJournalEntryId");
CREATE UNIQUE INDEX "SupplierCheque_company_number_open_key"
  ON "SupplierCheque"("companyId", lower("chequeNumber"))
  WHERE "status" IN ('PENDING', 'CLEARED');

ALTER TABLE "SupplierCheque"
  ADD CONSTRAINT "SupplierCheque_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SupplierCheque"
  ADD CONSTRAINT "SupplierCheque_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "SupplierPayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupplierCheque"
  ADD CONSTRAINT "SupplierCheque_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "LedgerAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupplierCheque"
  ADD CONSTRAINT "SupplierCheque_clearJournalEntryId_fkey" FOREIGN KEY ("clearJournalEntryId") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
