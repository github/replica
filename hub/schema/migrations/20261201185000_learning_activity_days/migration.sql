CREATE TABLE "learning_activity_days" (
    "id" UUID NOT NULL,
    "repository_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "runs" INTEGER NOT NULL,
    "comments_analyzed" INTEGER NOT NULL,
    "comments_tagged" INTEGER NOT NULL,
    "suggestions" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "learning_activity_days_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "learning_activity_days_repository_id_date_key"
ON "learning_activity_days"("repository_id", "date");

ALTER TABLE "learning_activity_days" ADD CONSTRAINT "learning_activity_days_repository_id_fkey"
FOREIGN KEY ("repository_id") REFERENCES "repositories"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

-- Retain daily counts before finished runs expire, without copying private run details.
INSERT INTO "learning_activity_days" (
    "id", "repository_id", "date", "runs", "comments_analyzed", "comments_tagged", "suggestions"
)
SELECT gen_random_uuid(), "repository_id",
       (COALESCE("started_at", "created_at") AT TIME ZONE 'UTC')::DATE AS "day",
       COUNT(*), SUM("comments_considered"), SUM("comments_labeled"), SUM("suggestions")
FROM "learning_runs"
WHERE "state" IN ('SUCCEEDED', 'FAILED')
GROUP BY "repository_id", "day";
