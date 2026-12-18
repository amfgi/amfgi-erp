-- LPO sheet editor. Adds one nullable column. Existing LPOs keep their values and get a sheet
-- built from their lines when opened. Deletes nothing.

ALTER TABLE "LocalPurchaseOrder" ADD COLUMN "document" JSONB;
