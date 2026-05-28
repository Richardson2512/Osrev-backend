-- AlterTable
ALTER TABLE "Mailbox" ADD COLUMN     "recovery_phase" TEXT NOT NULL DEFAULT 'healthy',
ADD COLUMN     "resilience_score" INTEGER NOT NULL DEFAULT 50;
