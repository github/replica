-- AlterTable
ALTER TABLE "review_comments" ADD COLUMN     "undo_expires_at" TIMESTAMPTZ(3);

-- CreateIndex
CREATE INDEX "review_comments_undo_expires_at_idx" ON "review_comments"("undo_expires_at");

-- Erased text after Undo ends leaves an empty body on deleted comments only.
ALTER TABLE "review_comments" DROP CONSTRAINT "review_comments_body_check";
ALTER TABLE "review_comments" ADD CONSTRAINT "review_comments_body_check"
CHECK (
    ("deleted_at" IS NOT NULL AND "body" = '')
    OR (octet_length(btrim("body")) > 0 AND octet_length("body") <= 10000)
);
