ALTER TABLE "Company" ADD COLUMN "accountingDefaultsVersion" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "LedgerStatementGroup" ADD COLUMN "systemKey" TEXT;
CREATE UNIQUE INDEX "LedgerStatementGroup_companyId_systemKey_key" ON "LedgerStatementGroup"("companyId", "systemKey");

ALTER TABLE "LedgerAccountType" ADD COLUMN "systemKey" TEXT;
CREATE UNIQUE INDEX "LedgerAccountType_companyId_systemKey_key" ON "LedgerAccountType"("companyId", "systemKey");

ALTER TABLE "LedgerAccount" ADD COLUMN "systemKey" TEXT;
CREATE UNIQUE INDEX "LedgerAccount_companyId_systemKey_key" ON "LedgerAccount"("companyId", "systemKey");
