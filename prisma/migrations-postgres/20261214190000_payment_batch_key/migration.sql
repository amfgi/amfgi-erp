-- Shared key for one receive or one pay across several documents. Existing rows stay null.

ALTER TABLE "SalesInvoiceReceipt" ADD COLUMN "batchKey" TEXT;
ALTER TABLE "SupplierPayment" ADD COLUMN "batchKey" TEXT;

CREATE INDEX "SalesInvoiceReceipt_companyId_batchKey_idx" ON "SalesInvoiceReceipt"("companyId", "batchKey");
CREATE INDEX "SupplierPayment_companyId_batchKey_idx" ON "SupplierPayment"("companyId", "batchKey");
