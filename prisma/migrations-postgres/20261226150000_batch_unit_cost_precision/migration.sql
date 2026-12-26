-- A price per base unit such as 5000 / 300 does not end after four decimals, so stock value came out a fils away from what was paid.
ALTER TABLE "StockBatch" ALTER COLUMN "unitCost" SET DATA TYPE DECIMAL(24,10);
ALTER TABLE "TransactionBatch" ALTER COLUMN "unitCost" SET DATA TYPE DECIMAL(24,10);

-- Batches whose price was cut at four decimals get it back from the total of their receipt.
UPDATE "StockBatch"
SET "unitCost" = "totalCost" / "quantityReceived"
WHERE "quantityReceived" > 0
  AND round("quantityReceived" * "unitCost", 4) <> "totalCost"
  AND round("totalCost" / "quantityReceived", 4) = "unitCost";
