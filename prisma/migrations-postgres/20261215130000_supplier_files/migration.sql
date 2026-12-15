-- Supplier document files. Adds a table only. Does not update existing rows.

CREATE TABLE "SupplierFile" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "supplierId" TEXT NOT NULL,
  "folder" TEXT NOT NULL,
  "fileName" TEXT NOT NULL,
  "extension" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL,
  "sizeBytes" INTEGER NOT NULL,
  "mediaUrl" TEXT NOT NULL,
  "driveFileId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "SupplierFile_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SupplierFile_companyId_supplierId_folder_createdAt_idx"
  ON "SupplierFile"("companyId", "supplierId", "folder", "createdAt");

ALTER TABLE "SupplierFile"
  ADD CONSTRAINT "SupplierFile_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SupplierFile"
  ADD CONSTRAINT "SupplierFile_companyId_supplierId_fkey"
  FOREIGN KEY ("companyId", "supplierId") REFERENCES "Supplier"("companyId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;
