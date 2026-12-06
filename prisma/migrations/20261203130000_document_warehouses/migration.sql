ALTER TABLE "SalesInvoice" ADD COLUMN "warehouseId" TEXT;
ALTER TABLE "PurchaseOrder" ADD COLUMN "warehouseId" TEXT;
ALTER TABLE "Bill" ADD COLUMN "receiptWarehouseId" TEXT;

CREATE INDEX "SalesInvoice_warehouseId_idx" ON "SalesInvoice"("warehouseId");
CREATE INDEX "PurchaseOrder_warehouseId_idx" ON "PurchaseOrder"("warehouseId");
CREATE INDEX "Bill_receiptWarehouseId_idx" ON "Bill"("receiptWarehouseId");

ALTER TABLE "SalesInvoice" ADD CONSTRAINT "SalesInvoice_warehouseId_fkey"
    FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_warehouseId_fkey"
    FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Bill" ADD CONSTRAINT "Bill_receiptWarehouseId_fkey"
    FOREIGN KEY ("receiptWarehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
