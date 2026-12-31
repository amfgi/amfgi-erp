-- A draft LPO has its sheet only: no lines and no number until it is submitted. Every LPO made before this is submitted.
ALTER TABLE "LocalPurchaseOrder" ADD COLUMN "isDraft" BOOLEAN NOT NULL DEFAULT false,
ALTER COLUMN "lpoNumber" DROP NOT NULL;
