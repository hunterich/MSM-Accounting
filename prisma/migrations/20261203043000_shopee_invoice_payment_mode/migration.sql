CREATE TYPE "MarketplacePaymentMode" AS ENUM ('DIRECT', 'SETTLEMENT_IMPORT');

ALTER TABLE "SalesInvoice"
ADD COLUMN "marketplaceConnectionId" TEXT,
ADD COLUMN "marketplacePaymentMode" "MarketplacePaymentMode";

CREATE INDEX "SalesInvoice_marketplaceConnectionId_idx" ON "SalesInvoice"("marketplaceConnectionId");

ALTER TABLE "SalesInvoice" ADD CONSTRAINT "SalesInvoice_marketplaceConnectionId_fkey"
FOREIGN KEY ("marketplaceConnectionId") REFERENCES "EcommerceConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE;
