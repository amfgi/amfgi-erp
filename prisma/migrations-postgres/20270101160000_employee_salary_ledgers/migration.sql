-- Salary, overtime, salary payable and advance accounts for each employee, and the entries payroll posts to them.
-- Only adds columns and tables. No existing row changes.
-- CreateEnum
CREATE TYPE "EmployeeLedgerPurpose" AS ENUM ('OFFICE_SALARY', 'LABOUR_SALARY', 'OVERTIME', 'PAYABLE', 'ADVANCE');

-- AlterTable
ALTER TABLE "EmployeeAdvance" ADD COLUMN     "cancelJournalEntryId" TEXT,
ADD COLUMN     "cancelledAt" TIMESTAMP(3),
ADD COLUMN     "journalEntryId" TEXT,
ADD COLUMN     "method" TEXT,
ADD COLUMN     "monthlyRecovery" DECIMAL(12,2),
ADD COLUMN     "paidFromAccountId" TEXT;

-- AlterTable
ALTER TABLE "LedgerAccount" ADD COLUMN     "employeeId" TEXT,
ADD COLUMN     "employeePurpose" "EmployeeLedgerPurpose";

-- AlterTable
ALTER TABLE "PayRun" ADD COLUMN     "journalEntryId" TEXT;

-- AlterTable
ALTER TABLE "PayRunLine" ADD COLUMN     "advanceDeducted" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "overtimeAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "salaryAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "wpsAmount" DECIMAL(12,2);

-- CreateTable
CREATE TABLE "EmployeeAdvanceRecovery" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "advanceId" TEXT NOT NULL,
    "payRunId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmployeeAdvanceRecovery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalaryPayment" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "payRunId" TEXT NOT NULL,
    "paymentDate" DATE NOT NULL,
    "method" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "journalEntryId" TEXT NOT NULL,
    "cancelledAt" TIMESTAMP(3),
    "cancelJournalEntryId" TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SalaryPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalaryPaymentLine" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "payRunLineId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "SalaryPaymentLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EmployeeAdvanceRecovery_companyId_payRunId_idx" ON "EmployeeAdvanceRecovery"("companyId", "payRunId");

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeAdvanceRecovery_advanceId_payRunId_key" ON "EmployeeAdvanceRecovery"("advanceId", "payRunId");

-- CreateIndex
CREATE UNIQUE INDEX "SalaryPayment_journalEntryId_key" ON "SalaryPayment"("journalEntryId");

-- CreateIndex
CREATE INDEX "SalaryPayment_companyId_payRunId_idx" ON "SalaryPayment"("companyId", "payRunId");

-- CreateIndex
CREATE INDEX "SalaryPaymentLine_payRunLineId_idx" ON "SalaryPaymentLine"("payRunLineId");

-- CreateIndex
CREATE INDEX "SalaryPaymentLine_companyId_employeeId_idx" ON "SalaryPaymentLine"("companyId", "employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "SalaryPaymentLine_paymentId_payRunLineId_key" ON "SalaryPaymentLine"("paymentId", "payRunLineId");

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeAdvance_journalEntryId_key" ON "EmployeeAdvance"("journalEntryId");

-- CreateIndex
CREATE UNIQUE INDEX "LedgerAccount_companyId_employeeId_employeePurpose_key" ON "LedgerAccount"("companyId", "employeeId", "employeePurpose");

-- CreateIndex
CREATE UNIQUE INDEX "PayRun_journalEntryId_key" ON "PayRun"("journalEntryId");

-- AddForeignKey
ALTER TABLE "EmployeeAdvance" ADD CONSTRAINT "EmployeeAdvance_paidFromAccountId_fkey" FOREIGN KEY ("paidFromAccountId") REFERENCES "LedgerAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeAdvance" ADD CONSTRAINT "EmployeeAdvance_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeAdvance" ADD CONSTRAINT "EmployeeAdvance_cancelJournalEntryId_fkey" FOREIGN KEY ("cancelJournalEntryId") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeAdvanceRecovery" ADD CONSTRAINT "EmployeeAdvanceRecovery_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeAdvanceRecovery" ADD CONSTRAINT "EmployeeAdvanceRecovery_advanceId_fkey" FOREIGN KEY ("advanceId") REFERENCES "EmployeeAdvance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeAdvanceRecovery" ADD CONSTRAINT "EmployeeAdvanceRecovery_payRunId_fkey" FOREIGN KEY ("payRunId") REFERENCES "PayRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayRun" ADD CONSTRAINT "PayRun_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalaryPayment" ADD CONSTRAINT "SalaryPayment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalaryPayment" ADD CONSTRAINT "SalaryPayment_payRunId_fkey" FOREIGN KEY ("payRunId") REFERENCES "PayRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalaryPayment" ADD CONSTRAINT "SalaryPayment_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "LedgerAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalaryPayment" ADD CONSTRAINT "SalaryPayment_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalaryPayment" ADD CONSTRAINT "SalaryPayment_cancelJournalEntryId_fkey" FOREIGN KEY ("cancelJournalEntryId") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalaryPaymentLine" ADD CONSTRAINT "SalaryPaymentLine_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalaryPaymentLine" ADD CONSTRAINT "SalaryPaymentLine_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "SalaryPayment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalaryPaymentLine" ADD CONSTRAINT "SalaryPaymentLine_payRunLineId_fkey" FOREIGN KEY ("payRunLineId") REFERENCES "PayRunLine"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalaryPaymentLine" ADD CONSTRAINT "SalaryPaymentLine_companyId_employeeId_fkey" FOREIGN KEY ("companyId", "employeeId") REFERENCES "Employee"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerAccount" ADD CONSTRAINT "LedgerAccount_companyId_employeeId_fkey" FOREIGN KEY ("companyId", "employeeId") REFERENCES "Employee"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
