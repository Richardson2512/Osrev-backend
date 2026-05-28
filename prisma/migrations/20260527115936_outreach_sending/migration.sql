-- CreateEnum
CREATE TYPE "MailboxProvider" AS ENUM ('SMTP', 'GMAIL', 'OUTLOOK', 'DRYRUN');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ActivityType" ADD VALUE 'EMAIL_CLICKED';
ALTER TYPE "ActivityType" ADD VALUE 'EMAIL_BOUNCED';
ALTER TYPE "ActivityType" ADD VALUE 'UNSUBSCRIBED';

-- AlterTable
ALTER TABLE "Campaign" ADD COLUMN     "sendWindowEnd" INTEGER NOT NULL DEFAULT 24,
ADD COLUMN     "sendWindowStart" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "CampaignEnrollment" ADD COLUMN     "lastMessageId" TEXT,
ADD COLUMN     "threadId" TEXT;

-- CreateTable
CREATE TABLE "Mailbox" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "provider" "MailboxProvider" NOT NULL DEFAULT 'DRYRUN',
    "fromName" TEXT,
    "fromEmail" TEXT NOT NULL,
    "smtpHost" TEXT,
    "smtpPort" INTEGER,
    "smtpUser" TEXT,
    "smtpPass" TEXT,
    "smtpSecure" BOOLEAN NOT NULL DEFAULT false,
    "dailyLimit" INTEGER NOT NULL DEFAULT 50,
    "minGapSeconds" INTEGER NOT NULL DEFAULT 90,
    "sentToday" INTEGER NOT NULL DEFAULT 0,
    "sentDate" TEXT,
    "lastSentAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Mailbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailMessage" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "campaignId" TEXT,
    "enrollmentId" TEXT,
    "contactId" TEXT,
    "mailboxId" TEXT,
    "stepOrder" INTEGER,
    "toEmail" TEXT NOT NULL,
    "fromEmail" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "bodyHtml" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "threadId" TEXT,
    "inReplyTo" TEXT,
    "trackToken" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SENT',
    "dryRun" BOOLEAN NOT NULL DEFAULT false,
    "error" TEXT,
    "sentAt" TIMESTAMP(3),
    "openedAt" TIMESTAMP(3),
    "firstClickAt" TIMESTAMP(3),
    "repliedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Suppression" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT 'MANUAL',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Suppression_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Mailbox_orgId_status_idx" ON "Mailbox"("orgId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "EmailMessage_trackToken_key" ON "EmailMessage"("trackToken");

-- CreateIndex
CREATE INDEX "EmailMessage_orgId_contactId_idx" ON "EmailMessage"("orgId", "contactId");

-- CreateIndex
CREATE INDEX "EmailMessage_orgId_campaignId_idx" ON "EmailMessage"("orgId", "campaignId");

-- CreateIndex
CREATE INDEX "Suppression_orgId_idx" ON "Suppression"("orgId");

-- CreateIndex
CREATE UNIQUE INDEX "Suppression_orgId_email_key" ON "Suppression"("orgId", "email");
