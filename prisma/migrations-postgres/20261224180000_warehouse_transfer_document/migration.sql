-- A warehouse transfer gets its own record and number (WT-0001), so it can be opened, printed and deleted as one.
-- Transfers already saved are grouped by their transferGroupId and numbered by date. No stock changes here.

CREATE TABLE "WarehouseTransfer" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "number" INTEGER NOT NULL,
  "date" TIMESTAMP(3) NOT NULL,
  "sourceWarehouseId" TEXT,
  "destinationWarehouseId" TEXT,
  "sourceWarehouseName" TEXT NOT NULL,
  "destinationWarehouseName" TEXT NOT NULL,
  "notes" TEXT,
  "createdById" TEXT,
  "createdByName" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "deletedAt" TIMESTAMP(3),
  "deletedById" TEXT,
  "deletedByName" TEXT,
  CONSTRAINT "WarehouseTransfer_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "Transaction" ADD COLUMN "warehouseTransferId" TEXT;

-- Putting stock back while editing a subcontract delivery note is not a transfer somebody made, so it gets no number.
CREATE TEMP TABLE "_transfer_row" AS
SELECT
  t."id" AS "transactionId",
  COALESCE(NULLIF(t."meta"->>'transferGroupId', ''), t."parentTransactionId", t."id") AS "transferId",
  t."type",
  t."companyId"
FROM "Transaction" t
WHERE t."referenceType" = 'warehouse_transfer'
  AND t."type" IN ('TRANSFER_OUT', 'TRANSFER_IN')
  AND t."deliveryNoteId" IS NULL
  AND COALESCE(t."notes", '') <> 'Reverse subcontract issue';

INSERT INTO "WarehouseTransfer" (
  "id", "companyId", "number", "date",
  "sourceWarehouseId", "destinationWarehouseId", "sourceWarehouseName", "destinationWarehouseName",
  "notes", "createdById", "createdByName", "createdAt", "updatedAt"
)
SELECT
  head."transferId",
  head."companyId",
  ROW_NUMBER() OVER (PARTITION BY head."companyId" ORDER BY head."date", head."createdAt", head."transferId"),
  head."date",
  source."id",
  destination."id",
  COALESCE(head."meta"->>'sourceWarehouseName', source."name", 'Unknown warehouse'),
  COALESCE(head."meta"->>'destinationWarehouseName', destination."name", head."counterpartCompany", 'Unknown warehouse'),
  head."notes",
  head."performedByUserId",
  COALESCE(head."performedByName", head."performedBy"),
  head."createdAt",
  head."createdAt"
FROM (
  SELECT DISTINCT ON (r."transferId") r."transferId", t.*
  FROM "_transfer_row" r
  JOIN "Transaction" t ON t."id" = r."transactionId"
  WHERE r."type" = 'TRANSFER_OUT'
  ORDER BY r."transferId", t."createdAt", t."id"
) head
LEFT JOIN "Warehouse" source ON source."id" = COALESCE(head."meta"->>'sourceWarehouseId', head."warehouseId")
LEFT JOIN "Warehouse" destination ON destination."id" = head."meta"->>'destinationWarehouseId';

UPDATE "Transaction" t
SET "warehouseTransferId" = r."transferId"
FROM "_transfer_row" r
JOIN "WarehouseTransfer" w ON w."id" = r."transferId"
WHERE t."id" = r."transactionId";

DROP TABLE "_transfer_row";

CREATE UNIQUE INDEX "WarehouseTransfer_companyId_number_key" ON "WarehouseTransfer"("companyId", "number");
CREATE INDEX "WarehouseTransfer_companyId_date_idx" ON "WarehouseTransfer"("companyId", "date");
CREATE INDEX "WarehouseTransfer_sourceWarehouseId_idx" ON "WarehouseTransfer"("sourceWarehouseId");
CREATE INDEX "WarehouseTransfer_destinationWarehouseId_idx" ON "WarehouseTransfer"("destinationWarehouseId");
CREATE INDEX "Transaction_warehouseTransferId_idx" ON "Transaction"("warehouseTransferId");

ALTER TABLE "WarehouseTransfer"
  ADD CONSTRAINT "WarehouseTransfer_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WarehouseTransfer"
  ADD CONSTRAINT "WarehouseTransfer_sourceWarehouseId_fkey" FOREIGN KEY ("sourceWarehouseId") REFERENCES "Warehouse"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "WarehouseTransfer"
  ADD CONSTRAINT "WarehouseTransfer_destinationWarehouseId_fkey" FOREIGN KEY ("destinationWarehouseId") REFERENCES "Warehouse"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Transaction"
  ADD CONSTRAINT "Transaction_warehouseTransferId_fkey" FOREIGN KEY ("warehouseTransferId") REFERENCES "WarehouseTransfer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
