-- Material income and cost account pointers. Adds the columns only. Does not insert accounts or change existing rows.

ALTER TABLE "Material" ADD COLUMN "incomeAccountId" TEXT;
ALTER TABLE "Material" ADD COLUMN "cogsAccountId" TEXT;

CREATE INDEX "Material_incomeAccountId_idx" ON "Material"("incomeAccountId");
CREATE INDEX "Material_cogsAccountId_idx" ON "Material"("cogsAccountId");

ALTER TABLE "Material"
  ADD CONSTRAINT "Material_incomeAccountId_fkey"
  FOREIGN KEY ("incomeAccountId") REFERENCES "LedgerAccount"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Material"
  ADD CONSTRAINT "Material_cogsAccountId_fkey"
  FOREIGN KEY ("cogsAccountId") REFERENCES "LedgerAccount"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
