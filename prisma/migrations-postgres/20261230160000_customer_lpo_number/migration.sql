-- The customer's own LPO number on a sales purchase order. Optional; poNumber stays our own serial.
ALTER TABLE "SalesQuery" ADD COLUMN "customerLpoNumber" VARCHAR(100);
