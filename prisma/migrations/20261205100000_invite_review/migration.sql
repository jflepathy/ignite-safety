-- AlterTable
ALTER TABLE "outreach_invites" ADD COLUMN "review" TEXT;
ALTER TABLE "outreach_invites" ADD COLUMN "dismissed" BOOLEAN NOT NULL DEFAULT false;
