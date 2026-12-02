ALTER TABLE "learning_decision_operations"
  ADD COLUMN "repository_scope" VARCHAR(500),
  ADD COLUMN "solo_store_key" VARCHAR(71);

-- Only a GitHub-backed repository had a known scope before this migration.
-- Leave earlier Solo decisions pending rather than guessing from today's checkout.
UPDATE "learning_decision_operations" AS operation
SET "repository_scope" = 'github.com/repositories/' || repository."github_repository_id"
FROM "repositories" AS repository
WHERE operation."repository_id" = repository."id"
  AND repository."local_path" IS NULL
  AND repository."github_repository_id" > 0;
