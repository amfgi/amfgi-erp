-- Links a journal line to its customer or supplier by id. Amounts, accounts, and names stay as they are.

ALTER TABLE "JournalLine" ADD COLUMN "customerId" TEXT;
ALTER TABLE "JournalLine" ADD COLUMN "supplierId" TEXT;

-- Existing manual lines get the id when their name fits exactly one customer or supplier.
-- The same rule as matchJournalParty: a receivable line looks at customers first, a payable line at suppliers first.
WITH named AS (
  SELECT
    line.id,
    account_type."systemKey" AS type_key,
    ARRAY(
      SELECT customer.id FROM "Customer" customer
      WHERE customer."companyId" = line."companyId" AND lower(btrim(customer.name)) = lower(btrim(line."partyName"))
    ) AS customers,
    ARRAY(
      SELECT supplier.id FROM "Supplier" supplier
      WHERE supplier."companyId" = line."companyId" AND lower(btrim(supplier.name)) = lower(btrim(line."partyName"))
    ) AS suppliers
  FROM "JournalLine" line
  JOIN "JournalEntry" entry ON entry.id = line."journalEntryId"
  JOIN "LedgerAccount" account ON account.id = line."accountId"
  JOIN "LedgerAccountType" account_type ON account_type.id = account."accountTypeId"
  WHERE btrim(COALESCE(line."partyName", '')) <> ''
    AND position(':' in COALESCE(entry."idempotencyKey", '')) = 0
),
narrowed AS (
  SELECT
    id,
    CASE WHEN type_key = 'accounts_payable' AND cardinality(suppliers) > 0 THEN ARRAY[]::TEXT[] ELSE customers END AS customers,
    CASE WHEN type_key = 'accounts_receivable' AND cardinality(customers) > 0 THEN ARRAY[]::TEXT[] ELSE suppliers END AS suppliers
  FROM named
)
UPDATE "JournalLine" line
SET "customerId" = narrowed.customers[1], "supplierId" = narrowed.suppliers[1]
FROM narrowed
WHERE narrowed.id = line.id
  AND cardinality(narrowed.customers) + cardinality(narrowed.suppliers) = 1;

CREATE INDEX "JournalLine_companyId_customerId_idx" ON "JournalLine"("companyId", "customerId");
CREATE INDEX "JournalLine_companyId_supplierId_idx" ON "JournalLine"("companyId", "supplierId");

ALTER TABLE "JournalLine"
  ADD CONSTRAINT "JournalLine_companyId_customerId_fkey"
  FOREIGN KEY ("companyId", "customerId") REFERENCES "Customer"("companyId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "JournalLine"
  ADD CONSTRAINT "JournalLine_companyId_supplierId_fkey"
  FOREIGN KEY ("companyId", "supplierId") REFERENCES "Supplier"("companyId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
