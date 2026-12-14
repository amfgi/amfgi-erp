-- Reference files for an invoice or a pay-bill receipt. Existing rows are not changed.
CREATE TABLE "PaymentDocument" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "targetKey" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "extension" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "mediaUrl" TEXT NOT NULL,
    "driveFileId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentDocument_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PaymentDocument_companyId_kind_targetKey_createdAt_idx" ON "PaymentDocument"("companyId", "kind", "targetKey", "createdAt");

ALTER TABLE "PaymentDocument" ADD CONSTRAINT "PaymentDocument_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
