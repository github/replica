-- Canvas pairings resolve their repository at approval, so starting one cannot reveal tracked names.
ALTER TABLE "canvas_pairings" ADD COLUMN "repository_name" VARCHAR(255);

UPDATE "canvas_pairings" AS "pairing"
SET "repository_name" = "repository"."name_with_owner"
FROM "repositories" AS "repository"
WHERE "repository"."id" = "pairing"."repository_id";

ALTER TABLE "canvas_pairings"
  ALTER COLUMN "repository_name" SET NOT NULL,
  ALTER COLUMN "repository_id" DROP NOT NULL,
  ADD CONSTRAINT "canvas_pairings_approved_repository_check"
    CHECK ("approved_at" IS NULL OR "repository_id" IS NOT NULL);

-- Canvas refresh tokens rotate on renewal. A new token stays pending until the client presents it,
-- so a lost renewal response can be retried; presenting the replaced token revokes the grant.
ALTER TABLE "canvas_grants"
  ADD COLUMN "pending_refresh_digest" VARCHAR(64),
  ADD COLUMN "previous_refresh_digest" VARCHAR(64);

CREATE UNIQUE INDEX "canvas_grants_pending_refresh_digest_key" ON "canvas_grants"("pending_refresh_digest");

CREATE UNIQUE INDEX "canvas_grants_previous_refresh_digest_key" ON "canvas_grants"("previous_refresh_digest");
