-- Proforma document editor. Adds columns and one table. Existing rows keep their values
-- (percent defaults to 100, so old line totals stay the same). Deletes nothing.

ALTER TABLE "SalesInvoice"
  ADD COLUMN "jobId" TEXT,
  ADD COLUMN "lpoNumber" VARCHAR(100),
  ADD COLUMN "document" JSONB,
  ADD COLUMN "deductionTotal" DECIMAL(18,2) NOT NULL DEFAULT 0;

ALTER TABLE "SalesInvoiceLine"
  ADD COLUMN "unit" VARCHAR(20),
  ADD COLUMN "percent" DECIMAL(7,3) NOT NULL DEFAULT 100;

CREATE TABLE "SalesInvoiceDeduction" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "invoiceId" TEXT NOT NULL,
  "label" VARCHAR(300) NOT NULL,
  "amount" DECIMAL(18,2) NOT NULL,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "SalesInvoiceDeduction_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SalesInvoiceDeduction_companyId_invoiceId_sortOrder_idx" ON "SalesInvoiceDeduction"("companyId", "invoiceId", "sortOrder");
CREATE INDEX "SalesInvoice_companyId_jobId_idx" ON "SalesInvoice"("companyId", "jobId");

ALTER TABLE "SalesInvoice"
  ADD CONSTRAINT "SalesInvoice_companyId_jobId_fkey" FOREIGN KEY ("companyId", "jobId") REFERENCES "Job"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SalesInvoiceDeduction"
  ADD CONSTRAINT "SalesInvoiceDeduction_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SalesInvoiceDeduction"
  ADD CONSTRAINT "SalesInvoiceDeduction_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "SalesInvoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
