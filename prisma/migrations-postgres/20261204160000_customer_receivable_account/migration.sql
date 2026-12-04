-- Customer receivable pointer. Adds the column only. Does not update existing rows.

ALTER TABLE "Customer" ADD COLUMN "receivableAccountId" TEXT;

CREATE INDEX "Customer_receivableAccountId_idx" ON "Customer"("receivableAccountId");

ALTER TABLE "Customer"
  ADD CONSTRAINT "Customer_receivableAccountId_fkey"
  FOREIGN KEY ("receivableAccountId") REFERENCES "LedgerAccount"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
