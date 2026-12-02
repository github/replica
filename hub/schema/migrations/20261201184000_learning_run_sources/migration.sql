-- AlterTable
ALTER TABLE "learning_runs"
ADD COLUMN "review_comments_due" BOOLEAN NOT NULL DEFAULT true,
ALTER COLUMN "snapshot_digest" DROP NOT NULL;
