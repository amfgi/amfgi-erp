-- Invoice drafts. A draft row is either a proforma or an invoice that is not posted yet; "kind" says which.
-- Converting a proforma makes a separate draft invoice that keeps the proforma's id, so the proforma stays
-- as it was and shows as Invoiced. Rows already issued or void are invoices. Adds columns. Deletes nothing.

CREATE TYPE "SalesInvoiceKind" AS ENUM ('PROFORMA', 'INVOICE');

ALTER TABLE "SalesInvoice"
  ADD COLUMN "kind" "SalesInvoiceKind" NOT NULL DEFAULT 'PROFORMA',
  ADD COLUMN "sourceProformaId" TEXT;

UPDATE "SalesInvoice" SET "kind" = 'INVOICE' WHERE "status" <> 'DRAFT';

CREATE INDEX "SalesInvoice_sourceProformaId_idx" ON "SalesInvoice"("sourceProformaId");
CREATE INDEX "SalesInvoice_companyId_kind_status_idx" ON "SalesInvoice"("companyId", "kind", "status");

ALTER TABLE "SalesInvoice"
  ADD CONSTRAINT "SalesInvoice_sourceProformaId_fkey" FOREIGN KEY ("sourceProformaId") REFERENCES "SalesInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
