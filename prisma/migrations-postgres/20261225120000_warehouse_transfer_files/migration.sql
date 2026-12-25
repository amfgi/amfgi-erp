-- Signed copies of warehouse transfers. Adds a table only. Does not update existing rows.

CREATE TABLE "WarehouseTransferFile" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "transferId" TEXT NOT NULL,
  "fileName" TEXT NOT NULL,
  "extension" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL,
  "sizeBytes" INTEGER NOT NULL,
  "mediaUrl" TEXT NOT NULL,
  "driveFileId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "WarehouseTransferFile_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "WarehouseTransferFile_companyId_transferId_createdAt_idx"
  ON "WarehouseTransferFile"("companyId", "transferId", "createdAt");

ALTER TABLE "WarehouseTransferFile"
  ADD CONSTRAINT "WarehouseTransferFile_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "WarehouseTransferFile"
  ADD CONSTRAINT "WarehouseTransferFile_transferId_fkey"
  FOREIGN KEY ("transferId") REFERENCES "WarehouseTransfer"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
