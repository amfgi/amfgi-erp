ALTER TABLE "Material" ADD COLUMN "buyingUomId" TEXT,
ADD COLUMN "sellingUomId" TEXT;

CREATE INDEX "Material_buyingUomId_idx" ON "Material"("buyingUomId");
CREATE INDEX "Material_sellingUomId_idx" ON "Material"("sellingUomId");

ALTER TABLE "Material" ADD CONSTRAINT "Material_buyingUomId_fkey" FOREIGN KEY ("buyingUomId") REFERENCES "MaterialUom"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Material" ADD CONSTRAINT "Material_sellingUomId_fkey" FOREIGN KEY ("sellingUomId") REFERENCES "MaterialUom"("id") ON DELETE SET NULL ON UPDATE CASCADE;
