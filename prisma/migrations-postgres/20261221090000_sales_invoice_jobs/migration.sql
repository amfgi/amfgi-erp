-- Several jobs (W.O) on one proforma or invoice. Adds a link table and copies each saved job into it.
-- SalesInvoice.jobId stays as the first job. Deletes nothing.

CREATE TABLE "SalesInvoiceJob" (
    "companyId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "SalesInvoiceJob_pkey" PRIMARY KEY ("invoiceId","jobId")
);

CREATE INDEX "SalesInvoiceJob_companyId_jobId_idx" ON "SalesInvoiceJob"("companyId", "jobId");

ALTER TABLE "SalesInvoiceJob" ADD CONSTRAINT "SalesInvoiceJob_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SalesInvoiceJob" ADD CONSTRAINT "SalesInvoiceJob_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "SalesInvoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SalesInvoiceJob" ADD CONSTRAINT "SalesInvoiceJob_companyId_jobId_fkey" FOREIGN KEY ("companyId", "jobId") REFERENCES "Job"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "SalesInvoiceJob" ("companyId", "invoiceId", "jobId", "sortOrder")
SELECT "companyId", "id", "jobId", 0 FROM "SalesInvoice" WHERE "jobId" IS NOT NULL
ON CONFLICT DO NOTHING;
