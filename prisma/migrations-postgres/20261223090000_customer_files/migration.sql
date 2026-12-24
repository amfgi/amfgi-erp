-- Customer document files. Adds a table only. Does not update existing rows.

CREATE TABLE "CustomerFile" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "folder" TEXT NOT NULL,
  "fileName" TEXT NOT NULL,
  "extension" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL,
  "sizeBytes" INTEGER NOT NULL,
  "mediaUrl" TEXT NOT NULL,
  "driveFileId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "CustomerFile_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CustomerFile_companyId_customerId_folder_createdAt_idx"
  ON "CustomerFile"("companyId", "customerId", "folder", "createdAt");

ALTER TABLE "CustomerFile"
  ADD CONSTRAINT "CustomerFile_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CustomerFile"
  ADD CONSTRAINT "CustomerFile_companyId_customerId_fkey"
  FOREIGN KEY ("companyId", "customerId") REFERENCES "Customer"("companyId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;
