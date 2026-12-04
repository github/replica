-- Public share export links need a password unless a Hub administrator allows links without one.
ALTER TABLE "sharing_settings" ADD COLUMN "optional_share_passwords" BOOLEAN NOT NULL DEFAULT false;
