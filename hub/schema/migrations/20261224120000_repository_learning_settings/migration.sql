-- AlterTable
ALTER TABLE "copilot_connections"
ADD COLUMN "review_comment_consent_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "repository_learning_settings" (
    "id" UUID NOT NULL,
    "repository_id" UUID NOT NULL,
    "notes_changed_by_membership_id" UUID,
    "review_comments_changed_by_membership_id" UUID,
    "note_grant_id" VARCHAR(255),
    "review_comment_grant_id" VARCHAR(255),
    "notes_changed_at" TIMESTAMPTZ(3),
    "notes_received_at" TIMESTAMPTZ(3),
    "review_comments_turned_off" BOOLEAN NOT NULL DEFAULT false,
    "review_comments_changed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "repository_learning_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "repository_learning_settings_repository_id_key"
ON "repository_learning_settings"("repository_id");

-- CreateIndex
CREATE INDEX "repository_learning_settings_notes_changed_by_membership_id_idx"
ON "repository_learning_settings"("notes_changed_by_membership_id");

-- CreateIndex
CREATE INDEX "repository_learning_settings_review_comments_changed_by_membership_id_idx"
ON "repository_learning_settings"("review_comments_changed_by_membership_id");

-- AddForeignKey
ALTER TABLE "repository_learning_settings"
ADD CONSTRAINT "repository_learning_settings_repository_id_fkey"
FOREIGN KEY ("repository_id") REFERENCES "repositories"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repository_learning_settings"
ADD CONSTRAINT "repository_learning_settings_notes_changed_by_membership_id_fkey"
FOREIGN KEY ("notes_changed_by_membership_id") REFERENCES "memberships"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repository_learning_settings"
ADD CONSTRAINT "repository_learning_settings_review_comments_changed_by_membership_id_fkey"
FOREIGN KEY ("review_comments_changed_by_membership_id") REFERENCES "memberships"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
