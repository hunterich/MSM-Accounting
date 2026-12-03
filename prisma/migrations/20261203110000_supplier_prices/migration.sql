-- Keep each effective price separately so purchase orders can use their own dates.
CREATE TABLE "SupplierPrice" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "effectiveDate" DATE NOT NULL,
    "price" DECIMAL(18,2) NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupplierPrice_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SupplierPrice_revision_key"
    ON "SupplierPrice"("organizationId", "vendorId", "itemId", "unit", "effectiveDate" DESC);
CREATE INDEX "SupplierPrice_history_idx"
    ON "SupplierPrice"("organizationId", "effectiveDate" DESC, "id" DESC);
CREATE INDEX "SupplierPrice_vendorId_idx" ON "SupplierPrice"("vendorId");
CREATE INDEX "SupplierPrice_itemId_idx" ON "SupplierPrice"("itemId");

ALTER TABLE "SupplierPrice" ADD CONSTRAINT "SupplierPrice_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SupplierPrice" ADD CONSTRAINT "SupplierPrice_vendorId_fkey"
    FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SupplierPrice" ADD CONSTRAINT "SupplierPrice_itemId_fkey"
    FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE CASCADE ON UPDATE CASCADE;
