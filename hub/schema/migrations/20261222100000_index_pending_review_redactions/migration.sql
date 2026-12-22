DROP INDEX "review_comments_pending_learning_redaction_idx";

CREATE INDEX "review_comments_pending_learning_redaction_idx"
ON "review_comments"("id")
WHERE "learning_redacted_at" IS NULL
  AND ("deleted_at" IS NOT NULL OR "learning_redaction_actor" IS NOT NULL);
