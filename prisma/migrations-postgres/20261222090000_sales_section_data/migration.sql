-- Data kept from proforma/invoice custom sections whose saved section has "Store data" on. New table only; changes nothing else.

CREATE TABLE "SalesSectionData" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "savedId" TEXT NOT NULL,
    "sectionName" VARCHAR(80) NOT NULL,
    "place" VARCHAR(10) NOT NULL,
    "title" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "fields" JSONB NOT NULL,
    "values" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SalesSectionData_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SalesSectionData_companyId_customerId_idx" ON "SalesSectionData"("companyId", "customerId");
CREATE INDEX "SalesSectionData_companyId_savedId_idx" ON "SalesSectionData"("companyId", "savedId");
CREATE INDEX "SalesSectionData_invoiceId_idx" ON "SalesSectionData"("invoiceId");
CREATE INDEX "SalesSectionData_values_idx" ON "SalesSectionData" USING GIN ("values" jsonb_path_ops);
ALTER TABLE "SalesSectionData" ADD CONSTRAINT "SalesSectionData_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SalesSectionData" ADD CONSTRAINT "SalesSectionData_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "SalesInvoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SalesSectionData" ADD CONSTRAINT "SalesSectionData_companyId_customerId_fkey" FOREIGN KEY ("companyId", "customerId") REFERENCES "Customer"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
