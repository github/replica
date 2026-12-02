-- AlterEnum
ALTER TYPE "LearningScoreTrigger" ADD VALUE 'REVIEW_FEEDBACK';

-- CreateTable
CREATE TABLE "learning_review_feedback" (
    "id" UUID NOT NULL,
    "repository_id" UUID NOT NULL,
    "prototype_id" UUID NOT NULL,
    "commit_sha" VARCHAR(64) NOT NULL,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "score_requested_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "learning_review_feedback_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "learning_review_feedback_repository_id_commit_sha_idx" ON "learning_review_feedback"("repository_id", "commit_sha");

-- CreateIndex
CREATE INDEX "learning_review_feedback_due_at_idx" ON "learning_review_feedback"("due_at");

-- CreateIndex
CREATE UNIQUE INDEX "learning_review_feedback_prototype_id_commit_sha_key" ON "learning_review_feedback"("prototype_id", "commit_sha");

-- AddForeignKey
ALTER TABLE "learning_review_feedback" ADD CONSTRAINT "learning_review_feedback_repository_id_fkey" FOREIGN KEY ("repository_id") REFERENCES "repositories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_review_feedback" ADD CONSTRAINT "learning_review_feedback_prototype_id_fkey" FOREIGN KEY ("prototype_id") REFERENCES "prototypes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
