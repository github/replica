-- Existing links stay on the legacy backend with no export state, password, or revisions.
CREATE TYPE "ShareLinkBackend" AS ENUM ('legacy', 'export');

CREATE TYPE "ShareLinkExportState" AS ENUM ('pending', 'active', 'revoking', 'revoked', 'failed');

ALTER TABLE "share_links"
ADD COLUMN "backend" "ShareLinkBackend" NOT NULL DEFAULT 'legacy',
ADD COLUMN "export_state" "ShareLinkExportState",
ADD COLUMN "password_hash" JSONB,
ADD COLUMN "policy_revision" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "written_policy_revision" INTEGER,
ADD COLUMN "files_deleted_at" TIMESTAMPTZ(3),
ADD COLUMN "export_attempted_at" TIMESTAMPTZ(3);

-- Every writer keeps legacy links free of export data and gives export links a hosted creator.
ALTER TABLE "share_links"
ADD CONSTRAINT "share_links_backend_check" CHECK (
  (
    "backend" = 'legacy'
    AND "export_state" IS NULL
    AND "password_hash" IS NULL
    AND "policy_revision" = 0
    AND "written_policy_revision" IS NULL
    AND "files_deleted_at" IS NULL
    AND "export_attempted_at" IS NULL
  )
  OR (
    "backend" = 'export'
    AND "export_state" IS NOT NULL
    AND "created_by_external_identity_id" IS NOT NULL
    AND "policy_revision" >= 0
    AND ("written_policy_revision" IS NULL OR "written_policy_revision" BETWEEN 0 AND "policy_revision")
  )
);

-- Recovery and cleanup sweeps scan only export links whose copied files remain, least recently
-- attempted first.
CREATE INDEX "share_links_export_work_idx"
ON "share_links"("export_attempted_at" ASC NULLS FIRST, "id")
WHERE "backend" = 'export' AND "files_deleted_at" IS NULL;
