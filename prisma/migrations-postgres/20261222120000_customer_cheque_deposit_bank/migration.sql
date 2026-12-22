-- A customer cheque gets its bank when it is cleared, not when it is received. Existing rows keep their bank.

ALTER TABLE "CustomerCheque" ALTER COLUMN "bankAccountId" DROP NOT NULL;
