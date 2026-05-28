-- AlterTable
ALTER TABLE "Mailbox" ADD COLUMN     "clean_sends_since_phase" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "consecutive_pauses" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "last_bounce_at" TIMESTAMP(3),
ADD COLUMN     "paused_at" TIMESTAMP(3),
ADD COLUMN     "paused_reason" TEXT,
ADD COLUMN     "phase_entered_at" TIMESTAMP(3);
