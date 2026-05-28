-- CreateEnum
CREATE TYPE "InboundSource" AS ENUM ('FORM', 'WEB_VISITOR', 'AD_CONVERSION', 'CHAT', 'CONTENT', 'DEMO_REQUEST', 'INBOUND_EMAIL', 'OTHER');

-- CreateEnum
CREATE TYPE "CaptureStatus" AS ENUM ('NEW', 'RESOLVED', 'MERGE_CONFLICT', 'DISCARDED');

-- CreateEnum
CREATE TYPE "VisitorTier" AS ENUM ('FIRST_PARTY', 'IP_COMPANY', 'CONTACT_PERSON');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ActivityType" ADD VALUE 'LEAD_CAPTURED';
ALTER TYPE "ActivityType" ADD VALUE 'LEAD_QUALIFIED';
ALTER TYPE "ActivityType" ADD VALUE 'LEAD_ROUTED';
ALTER TYPE "ActivityType" ADD VALUE 'VISITOR_IDENTIFIED';

-- CreateTable
CREATE TABLE "CapturedLead" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "source" "InboundSource" NOT NULL DEFAULT 'FORM',
    "email" TEXT,
    "fullName" TEXT,
    "company" TEXT,
    "domain" TEXT,
    "phone" TEXT,
    "utm" JSONB,
    "campaignId" TEXT,
    "consent" JSONB,
    "rawPayload" JSONB NOT NULL DEFAULT '{}',
    "status" "CaptureStatus" NOT NULL DEFAULT 'NEW',
    "resolvedContactId" TEXT,
    "resolvedAccountId" TEXT,
    "conflictFields" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),

    CONSTRAINT "CapturedLead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Visitor" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "visitorId" TEXT NOT NULL,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "pageCount" INTEGER NOT NULL DEFAULT 0,
    "tier" "VisitorTier",
    "confidence" DOUBLE PRECISION,
    "source" TEXT,
    "companyName" TEXT,
    "companyDomain" TEXT,
    "region" TEXT,
    "resolvedAccountId" TEXT,
    "resolvedContactId" TEXT,
    "lastPath" TEXT,
    "intentScore" INTEGER NOT NULL DEFAULT 0,
    "identifiedAt" TIMESTAMP(3),
    "tier2Charged" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Visitor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VisitorEvent" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "visitorRef" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "referrer" TEXT,
    "utm" JSONB,
    "dwellSec" INTEGER NOT NULL DEFAULT 0,
    "ip" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VisitorEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RoutingDecision" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "ranked" JSONB NOT NULL DEFAULT '[]',
    "chosenRepId" TEXT,
    "splitWithRepId" TEXT,
    "conflict" BOOLEAN NOT NULL DEFAULT false,
    "rationale" TEXT,
    "slaDueAt" TIMESTAMP(3) NOT NULL,
    "slaBreached" BOOLEAN NOT NULL DEFAULT false,
    "actedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RoutingDecision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CapturedLead_orgId_status_idx" ON "CapturedLead"("orgId", "status");

-- CreateIndex
CREATE INDEX "CapturedLead_orgId_createdAt_idx" ON "CapturedLead"("orgId", "createdAt");

-- CreateIndex
CREATE INDEX "Visitor_orgId_lastSeenAt_idx" ON "Visitor"("orgId", "lastSeenAt");

-- CreateIndex
CREATE INDEX "Visitor_orgId_tier_idx" ON "Visitor"("orgId", "tier");

-- CreateIndex
CREATE UNIQUE INDEX "Visitor_orgId_visitorId_key" ON "Visitor"("orgId", "visitorId");

-- CreateIndex
CREATE INDEX "VisitorEvent_orgId_createdAt_idx" ON "VisitorEvent"("orgId", "createdAt");

-- CreateIndex
CREATE INDEX "VisitorEvent_visitorRef_idx" ON "VisitorEvent"("visitorRef");

-- CreateIndex
CREATE INDEX "RoutingDecision_orgId_contactId_idx" ON "RoutingDecision"("orgId", "contactId");

-- CreateIndex
CREATE INDEX "RoutingDecision_orgId_slaBreached_idx" ON "RoutingDecision"("orgId", "slaBreached");

-- AddForeignKey
ALTER TABLE "VisitorEvent" ADD CONSTRAINT "VisitorEvent_visitorRef_fkey" FOREIGN KEY ("visitorRef") REFERENCES "Visitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
