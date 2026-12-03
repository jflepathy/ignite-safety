-- AlterTable
ALTER TABLE "work_orders" ADD COLUMN "source" TEXT;

-- CreateTable
CREATE TABLE "outreach_invites" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "campaign" TEXT NOT NULL,
    "clientKey" TEXT NOT NULL,
    "customerId" TEXT,
    "clientName" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "extinguishers" INTEGER NOT NULL DEFAULT 0,
    "hoseReels" INTEGER NOT NULL DEFAULT 0,
    "fireBlankets" INTEGER NOT NULL DEFAULT 0,
    "detectors" INTEGER NOT NULL DEFAULT 0,
    "otherItems" INTEGER NOT NULL DEFAULT 0,
    "lastServiceMonth" TIMESTAMP(3),
    "emailSentAt" TIMESTAMP(3),
    "smsSentAt" TIMESTAMP(3),
    "whatsappSentAt" TIMESTAMP(3),
    "openedAt" TIMESTAMP(3),
    "bookedAt" TIMESTAMP(3),
    "workOrderId" TEXT,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "outreach_invites_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "outreach_invites_token_key" ON "outreach_invites"("token");
CREATE UNIQUE INDEX "outreach_invites_clientKey_campaign_key" ON "outreach_invites"("clientKey", "campaign");
CREATE INDEX "outreach_invites_campaign_idx" ON "outreach_invites"("campaign");
