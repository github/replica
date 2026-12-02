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

-- Canvas refresh tokens rotate on renewal. A grant keeps its current token in canvas_grants and
-- its pending and retired tokens here. Presenting a pending token makes it current; presenting a
-- retired token revokes the grant.
CREATE TABLE "canvas_refresh_tokens" (
    "id" UUID NOT NULL,
    "grant_id" INTEGER NOT NULL,
    "digest" VARCHAR(64) NOT NULL,
    "retired_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "canvas_refresh_tokens_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "canvas_refresh_tokens_digest_key" ON "canvas_refresh_tokens"("digest");

CREATE INDEX "canvas_refresh_tokens_grant_id_retired_at_idx" ON "canvas_refresh_tokens"("grant_id", "retired_at");

ALTER TABLE "canvas_refresh_tokens" ADD CONSTRAINT "canvas_refresh_tokens_grant_id_fkey" FOREIGN KEY ("grant_id") REFERENCES "canvas_grants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
