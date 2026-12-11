-- CreateEnum
CREATE TYPE "EnsembleArtifactKind" AS ENUM ('BASELINE', 'PROPOSAL', 'VERSION');

-- CreateEnum
CREATE TYPE "EnsembleArtifactOrigin" AS ENUM ('SCRIPTED', 'REMOTE', 'HUMAN', 'MERGE');

-- CreateEnum
CREATE TYPE "EnsembleArtifactStatus" AS ENUM ('ADMITTED', 'REJECTED', 'ACCEPTED', 'DECLINED', 'APPROVED');

-- CreateEnum
CREATE TYPE "EnsembleDecisionKind" AS ENUM ('ACCEPT', 'REJECT', 'APPROVE');

-- CreateEnum
CREATE TYPE "EnsembleSeat" AS ENUM ('PRODUCT', 'FORGE', 'LOOM', 'ECHO');

-- CreateEnum
CREATE TYPE "EnsembleSessionState" AS ENUM ('REVIEWING', 'APPROVED', 'FAILED');

-- CreateTable
CREATE TABLE "ensemble_artifacts" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "parent_ids" UUID[],
    "kind" "EnsembleArtifactKind" NOT NULL,
    "seat" "EnsembleSeat",
    "origin" "EnsembleArtifactOrigin" NOT NULL,
    "status" "EnsembleArtifactStatus" NOT NULL,
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "edits" JSONB NOT NULL,
    "html" TEXT NOT NULL,
    "content_hash" VARCHAR(71) NOT NULL,
    "change_kinds" VARCHAR(20)[],
    "violations" JSONB NOT NULL,
    "rationale" TEXT NOT NULL,
    "basis_digest" VARCHAR(71),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ensemble_artifacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ensemble_decisions" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "artifact_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "decision" "EnsembleDecisionKind" NOT NULL,
    "content_hash" VARCHAR(71) NOT NULL,
    "note" VARCHAR(2000),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ensemble_decisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ensemble_events" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "artifact_id" UUID,
    "actor_id" UUID,
    "sequence" INTEGER NOT NULL,
    "type" VARCHAR(60) NOT NULL,
    "seat" "EnsembleSeat",
    "detail" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ensemble_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ensemble_sessions" (
    "id" UUID NOT NULL,
    "repository_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "brief" TEXT NOT NULL,
    "brief_digest" VARCHAR(71) NOT NULL,
    "acceptance_criteria" JSONB NOT NULL,
    "state" "EnsembleSessionState" NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ensemble_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ensemble_artifacts_session_id_created_at_idx" ON "ensemble_artifacts"("session_id", "created_at");

-- CreateIndex
CREATE INDEX "ensemble_decisions_session_id_created_at_idx" ON "ensemble_decisions"("session_id", "created_at");

-- CreateIndex
CREATE INDEX "ensemble_decisions_artifact_id_idx" ON "ensemble_decisions"("artifact_id");

-- CreateIndex
CREATE INDEX "ensemble_decisions_actor_id_idx" ON "ensemble_decisions"("actor_id");

-- CreateIndex
CREATE UNIQUE INDEX "ensemble_events_session_id_sequence_key" ON "ensemble_events"("session_id", "sequence");

-- CreateIndex
CREATE INDEX "ensemble_sessions_repository_id_created_at_idx" ON "ensemble_sessions"("repository_id", "created_at");

-- CreateIndex
CREATE INDEX "ensemble_sessions_created_by_id_idx" ON "ensemble_sessions"("created_by_id");

-- AddForeignKey
ALTER TABLE "ensemble_artifacts" ADD CONSTRAINT "ensemble_artifacts_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "ensemble_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ensemble_decisions" ADD CONSTRAINT "ensemble_decisions_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "ensemble_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ensemble_decisions" ADD CONSTRAINT "ensemble_decisions_artifact_id_fkey" FOREIGN KEY ("artifact_id") REFERENCES "ensemble_artifacts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ensemble_decisions" ADD CONSTRAINT "ensemble_decisions_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ensemble_events" ADD CONSTRAINT "ensemble_events_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "ensemble_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ensemble_sessions" ADD CONSTRAINT "ensemble_sessions_repository_id_fkey" FOREIGN KEY ("repository_id") REFERENCES "repositories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ensemble_sessions" ADD CONSTRAINT "ensemble_sessions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Decisions and events are history: they are never changed or removed.
CREATE FUNCTION prevent_ensemble_history_changes()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'Ensemble decisions and events are append-only.';
END;
$$;

CREATE TRIGGER "ensemble_decisions_immutable"
BEFORE UPDATE OR DELETE ON "ensemble_decisions"
FOR EACH ROW EXECUTE FUNCTION prevent_ensemble_history_changes();

CREATE TRIGGER "ensemble_events_immutable"
BEFORE UPDATE OR DELETE ON "ensemble_events"
FOR EACH ROW EXECUTE FUNCTION prevent_ensemble_history_changes();

-- An artifact's content, lineage, and origin are fixed when it is created; only its review status
-- may change afterwards.
CREATE FUNCTION prevent_ensemble_artifact_content_changes()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Ensemble artifacts cannot be deleted.';
    END IF;
    IF NEW."session_id" IS DISTINCT FROM OLD."session_id"
        OR NEW."parent_ids" IS DISTINCT FROM OLD."parent_ids"
        OR NEW."kind" IS DISTINCT FROM OLD."kind"
        OR NEW."seat" IS DISTINCT FROM OLD."seat"
        OR NEW."origin" IS DISTINCT FROM OLD."origin"
        OR NEW."attempt" IS DISTINCT FROM OLD."attempt"
        OR NEW."edits" IS DISTINCT FROM OLD."edits"
        OR NEW."html" IS DISTINCT FROM OLD."html"
        OR NEW."content_hash" IS DISTINCT FROM OLD."content_hash"
        OR NEW."change_kinds" IS DISTINCT FROM OLD."change_kinds"
        OR NEW."violations" IS DISTINCT FROM OLD."violations"
        OR NEW."rationale" IS DISTINCT FROM OLD."rationale"
        OR NEW."basis_digest" IS DISTINCT FROM OLD."basis_digest"
        OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
        RAISE EXCEPTION 'Ensemble artifact content is immutable.';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "ensemble_artifacts_content_immutable"
BEFORE UPDATE OR DELETE ON "ensemble_artifacts"
FOR EACH ROW EXECUTE FUNCTION prevent_ensemble_artifact_content_changes();
