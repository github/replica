-- CreateTable
CREATE TABLE "repository_private_preview_settings" (
    "id" UUID NOT NULL,
    "repository_id" UUID NOT NULL,
    "changed_by_membership_id" UUID,
    "publishing_enabled" BOOLEAN NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "repository_private_preview_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "repository_private_preview_settings_repository_id_key" ON "repository_private_preview_settings"("repository_id");

-- CreateIndex
CREATE INDEX "repository_private_preview_settings_changed_by_membership_i_idx" ON "repository_private_preview_settings"("changed_by_membership_id");

-- AddForeignKey
ALTER TABLE "repository_private_preview_settings" ADD CONSTRAINT "repository_private_preview_settings_repository_id_fkey" FOREIGN KEY ("repository_id") REFERENCES "repositories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repository_private_preview_settings" ADD CONSTRAINT "repository_private_preview_settings_changed_by_membership__fkey" FOREIGN KEY ("changed_by_membership_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;
