-- One deposit can take several petty cash receipts, plus an adjustment that rounds the money taken to the bank.
-- Every deposit already saved keeps its receipt as its one item, with no adjustment.

CREATE TABLE "PettyCashDepositItem" (
  "id" TEXT NOT NULL,
  "depositId" TEXT NOT NULL,
  "receiptId" TEXT NOT NULL,
  "amount" DECIMAL(18,2) NOT NULL,
  "cancelledAt" TIMESTAMP(3),
  CONSTRAINT "PettyCashDepositItem_pkey" PRIMARY KEY ("id")
);

INSERT INTO "PettyCashDepositItem" ("id", "depositId", "receiptId", "amount", "cancelledAt")
SELECT "id", "id", "receiptId", "amount", "cancelledAt" FROM "PettyCashDeposit";

CREATE UNIQUE INDEX "PettyCashDepositItem_depositId_receiptId_key" ON "PettyCashDepositItem"("depositId", "receiptId");
CREATE INDEX "PettyCashDepositItem_receiptId_idx" ON "PettyCashDepositItem"("receiptId");

-- One receipt can be in the bank only once.
CREATE UNIQUE INDEX "PettyCashDepositItem_one_active_receipt"
  ON "PettyCashDepositItem" ("receiptId")
  WHERE "cancelledAt" IS NULL;

ALTER TABLE "PettyCashDepositItem"
  ADD CONSTRAINT "PettyCashDepositItem_depositId_fkey" FOREIGN KEY ("depositId") REFERENCES "PettyCashDeposit"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PettyCashDepositItem"
  ADD CONSTRAINT "PettyCashDepositItem_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "SalesInvoiceReceipt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PettyCashDeposit" ADD COLUMN "adjustment" DECIMAL(18,2) NOT NULL DEFAULT 0;

-- The receipt now lives on the item. Dropping the column also drops its index and foreign key.
DROP INDEX "PettyCashDeposit_one_active_receipt";
ALTER TABLE "PettyCashDeposit" DROP COLUMN "receiptId";
