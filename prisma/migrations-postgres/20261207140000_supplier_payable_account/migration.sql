-- Supplier payable pointer. Adds the column only. Does not update existing rows.

ALTER TABLE "Supplier" ADD COLUMN "payableAccountId" TEXT;

CREATE INDEX "Supplier_payableAccountId_idx" ON "Supplier"("payableAccountId");

ALTER TABLE "Supplier"
  ADD CONSTRAINT "Supplier_payableAccountId_fkey"
  FOREIGN KEY ("payableAccountId") REFERENCES "LedgerAccount"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
