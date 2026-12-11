-- Company VAT percent. Adds the column only. Does not update existing rows.

ALTER TABLE "Company" ADD COLUMN "vatPercent" DECIMAL(5,2);
