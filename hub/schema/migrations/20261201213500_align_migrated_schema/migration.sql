-- Restore Prisma's default ON UPDATE CASCADE on foreign keys first created without it.
ALTER TABLE "user_profiles"
  DROP CONSTRAINT "user_profiles_user_id_fkey",
  ADD CONSTRAINT "user_profiles_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "hub_sessions"
  DROP CONSTRAINT "hub_sessions_external_identity_id_fkey",
  DROP CONSTRAINT "hub_sessions_provider_revision_id_fkey",
  ADD CONSTRAINT "hub_sessions_external_identity_id_fkey"
    FOREIGN KEY ("external_identity_id") REFERENCES "external_identities"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "hub_sessions_provider_revision_id_fkey"
    FOREIGN KEY ("provider_revision_id") REFERENCES "authentication_provider_revisions"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "sensitive_authorizations"
  DROP CONSTRAINT "sensitive_authorizations_hub_session_id_fkey",
  DROP CONSTRAINT "sensitive_authorizations_actor_membership_id_fkey",
  DROP CONSTRAINT "sensitive_authorizations_external_identity_id_fkey",
  ADD CONSTRAINT "sensitive_authorizations_hub_session_id_fkey"
    FOREIGN KEY ("hub_session_id") REFERENCES "hub_sessions"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "sensitive_authorizations_actor_membership_id_fkey"
    FOREIGN KEY ("actor_membership_id") REFERENCES "memberships"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "sensitive_authorizations_external_identity_id_fkey"
    FOREIGN KEY ("external_identity_id") REFERENCES "external_identities"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "authorization_attempts"
  DROP CONSTRAINT "authorization_attempts_sensitive_authorization_id_fkey",
  ADD CONSTRAINT "authorization_attempts_sensitive_authorization_id_fkey"
    FOREIGN KEY ("sensitive_authorization_id") REFERENCES "sensitive_authorizations"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- Revocation checks filter runtime deletions by these selectors within a repository.
CREATE INDEX "decision_runtime_deletions_repository_id_export_id_idx"
  ON "decision_runtime_deletions"("repository_id", "export_id");
CREATE INDEX "decision_runtime_deletions_repository_id_grant_id_idx"
  ON "decision_runtime_deletions"("repository_id", "grant_id");
CREATE INDEX "decision_runtime_deletions_repository_id_taskset_digest_idx"
  ON "decision_runtime_deletions"("repository_id", "taskset_digest");
