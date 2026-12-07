CREATE TABLE "BillingRunSummary" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "lastCheckedAt" TIMESTAMP(3) NOT NULL,
    "lastActivityAt" TIMESTAMP(3),
    "generated" INTEGER NOT NULL DEFAULT 0,
    "errorCount" INTEGER NOT NULL DEFAULT 0,
    "details" JSONB,
    CONSTRAINT "BillingRunSummary_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BillingRunSummary_organizationId_kind_key" ON "BillingRunSummary"("organizationId", "kind");
ALTER TABLE "BillingRunSummary" ADD CONSTRAINT "BillingRunSummary_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
