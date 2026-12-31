-- Jobs made from a sales purchase order used to get our own PO number as their LPO number.
-- Clear it only where it is exactly that order's PO number; the customer's real LPO numbers stay.
-- A variation that copied its parent's number is cleared with it, so its value is not counted as extra work.
UPDATE "Job" AS j
SET "lpoNumber" = NULL
FROM "SalesQuery" AS q
WHERE q."companyId" = j."companyId"
  AND (q."jobId" = j."id" OR q."jobId" = j."parentJobId")
  AND j."lpoNumber" = q."poNumber";
