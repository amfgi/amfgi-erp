CREATE TABLE "LocalPurchaseOrder" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "lpoNumber" VARCHAR(100) NOT NULL,
    "supplierId" TEXT NOT NULL,
    "orderDate" TIMESTAMP(3) NOT NULL,
    "expectedDate" TIMESTAMP(3),
    "notes" TEXT,
    "includeTax" BOOLEAN NOT NULL DEFAULT false,
    "taxAmount" DECIMAL(18,4),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LocalPurchaseOrder_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LocalPurchaseOrderLine" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "localPurchaseOrderId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "materialId" TEXT NOT NULL,
    "quantity" DECIMAL(18,3) NOT NULL,
    "quantityUomId" TEXT,
    "unitCost" DECIMAL(18,4) NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LocalPurchaseOrderLine_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LocalPurchaseOrder_companyId_lpoNumber_key" ON "LocalPurchaseOrder"("companyId", "lpoNumber");
CREATE UNIQUE INDEX "LocalPurchaseOrder_companyId_id_key" ON "LocalPurchaseOrder"("companyId", "id");
CREATE INDEX "LocalPurchaseOrder_companyId_supplierId_idx" ON "LocalPurchaseOrder"("companyId", "supplierId");
CREATE INDEX "LocalPurchaseOrder_companyId_orderDate_idx" ON "LocalPurchaseOrder"("companyId", "orderDate");

CREATE UNIQUE INDEX "LocalPurchaseOrderLine_localPurchaseOrderId_lineNo_key" ON "LocalPurchaseOrderLine"("localPurchaseOrderId", "lineNo");
CREATE INDEX "LocalPurchaseOrderLine_companyId_materialId_idx" ON "LocalPurchaseOrderLine"("companyId", "materialId");
CREATE INDEX "LocalPurchaseOrderLine_companyId_warehouseId_idx" ON "LocalPurchaseOrderLine"("companyId", "warehouseId");

ALTER TABLE "LocalPurchaseOrder" ADD CONSTRAINT "LocalPurchaseOrder_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LocalPurchaseOrder" ADD CONSTRAINT "LocalPurchaseOrder_companyId_supplierId_fkey" FOREIGN KEY ("companyId", "supplierId") REFERENCES "Supplier"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "LocalPurchaseOrderLine" ADD CONSTRAINT "LocalPurchaseOrderLine_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LocalPurchaseOrderLine" ADD CONSTRAINT "LocalPurchaseOrderLine_companyId_localPurchaseOrderId_fkey" FOREIGN KEY ("companyId", "localPurchaseOrderId") REFERENCES "LocalPurchaseOrder"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LocalPurchaseOrderLine" ADD CONSTRAINT "LocalPurchaseOrderLine_companyId_materialId_fkey" FOREIGN KEY ("companyId", "materialId") REFERENCES "Material"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LocalPurchaseOrderLine" ADD CONSTRAINT "LocalPurchaseOrderLine_quantityUomId_fkey" FOREIGN KEY ("quantityUomId") REFERENCES "MaterialUom"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LocalPurchaseOrderLine" ADD CONSTRAINT "LocalPurchaseOrderLine_companyId_warehouseId_fkey" FOREIGN KEY ("companyId", "warehouseId") REFERENCES "Warehouse"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
