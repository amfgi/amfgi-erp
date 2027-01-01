-- Every save and post of a proforma/invoice section with "Store data" on, with its date and time. New table only; changes nothing else.

CREATE TABLE "SalesSectionDataHistory" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "savedId" TEXT NOT NULL,
    "sectionName" VARCHAR(80) NOT NULL,
    "event" VARCHAR(10) NOT NULL,
    "kind" "SalesInvoiceKind" NOT NULL,
    "documentNumber" TEXT NOT NULL,
    "documentDate" DATE NOT NULL,
    "title" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "fields" JSONB NOT NULL,
    "values" JSONB NOT NULL,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SalesSectionDataHistory_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SalesSectionDataHistory_companyId_savedId_createdAt_idx" ON "SalesSectionDataHistory"("companyId", "savedId", "createdAt");
CREATE INDEX "SalesSectionDataHistory_companyId_documentDate_idx" ON "SalesSectionDataHistory"("companyId", "documentDate");
CREATE INDEX "SalesSectionDataHistory_invoiceId_createdAt_idx" ON "SalesSectionDataHistory"("invoiceId", "createdAt");
CREATE INDEX "SalesSectionDataHistory_values_idx" ON "SalesSectionDataHistory" USING GIN ("values" jsonb_path_ops);
ALTER TABLE "SalesSectionDataHistory" ADD CONSTRAINT "SalesSectionDataHistory_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- What is stored already starts the history, dated when it was stored.
INSERT INTO "SalesSectionDataHistory" ("id", "companyId", "invoiceId", "customerId", "savedId", "sectionName", "event", "kind", "documentNumber", "documentDate", "title", "text", "fields", "values", "createdAt")
SELECT d."id", d."companyId", d."invoiceId", d."customerId", d."savedId", d."sectionName", 'STORED', i."kind",
       CASE WHEN i."kind" = 'PROFORMA' THEN COALESCE(i."proformaNumber", i."invoiceNumber") ELSE i."invoiceNumber" END,
       i."invoiceDate", d."title", d."text", d."fields", d."values", d."createdAt"
FROM "SalesSectionData" d
JOIN "SalesInvoice" i ON i."id" = d."invoiceId";
