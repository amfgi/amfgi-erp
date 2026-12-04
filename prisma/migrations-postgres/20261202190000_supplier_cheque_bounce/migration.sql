ALTER TYPE "SupplierChequeStatus" ADD VALUE IF NOT EXISTS 'BOUNCED';

ALTER TABLE "SupplierCheque" ADD COLUMN "bouncedOn" DATE;
