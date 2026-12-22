-- Inventory account per material, the material on stock journal lines, and the material and stock choice on invoice lines.
-- Adds only. The update below fills the new column on dispatch entries that are already posted; no amount changes.

ALTER TABLE "Material" ADD COLUMN "inventoryAccountId" TEXT;
CREATE INDEX "Material_inventoryAccountId_idx" ON "Material"("inventoryAccountId");
ALTER TABLE "Material" ADD CONSTRAINT "Material_inventoryAccountId_fkey" FOREIGN KEY ("inventoryAccountId") REFERENCES "LedgerAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "JournalLine" ADD COLUMN "materialId" TEXT;
CREATE INDEX "JournalLine_materialId_idx" ON "JournalLine"("materialId");
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SalesInvoiceLine" ADD COLUMN "materialId" TEXT;
ALTER TABLE "SalesInvoiceLine" ADD COLUMN "takeStock" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "SalesInvoiceLine_materialId_idx" ON "SalesInvoiceLine"("materialId");
ALTER TABLE "SalesInvoiceLine" ADD CONSTRAINT "SalesInvoiceLine_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Dispatch and return entries already posted: remember the material on their Inventory line.
UPDATE "JournalLine" AS line
SET "materialId" = stock."materialId"
FROM "JournalEntry" AS entry, "Transaction" AS stock, "LedgerAccount" AS account
WHERE line."journalEntryId" = entry."id"
  AND account."id" = line."accountId"
  AND account."systemKey" = 'inventory'
  AND stock."companyId" = entry."companyId"
  AND entry."idempotencyKey" IN ('dispatch-cogs:' || stock."id", 'dispatch-cogs-return:' || stock."id");
