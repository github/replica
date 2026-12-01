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
-- so a lost renewal response can be retried. Every replaced token is kept until its grant is deleted,
-- and presenting one again revokes the grant.
ALTER TABLE "canvas_grants" ADD COLUMN "pending_refresh_digest" VARCHAR(64);

CREATE UNIQUE INDEX "canvas_grants_pending_refresh_digest_key" ON "canvas_grants"("pending_refresh_digest");

CREATE TABLE "canvas_retired_refresh_tokens" (
    "digest" VARCHAR(64) NOT NULL,
    "grant_id" INTEGER NOT NULL,
    "retired_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "canvas_retired_refresh_tokens_pkey" PRIMARY KEY ("digest")
);

CREATE INDEX "canvas_retired_refresh_tokens_grant_id_idx" ON "canvas_retired_refresh_tokens"("grant_id");

ALTER TABLE "canvas_retired_refresh_tokens" ADD CONSTRAINT "canvas_retired_refresh_tokens_grant_id_fkey" FOREIGN KEY ("grant_id") REFERENCES "canvas_grants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
