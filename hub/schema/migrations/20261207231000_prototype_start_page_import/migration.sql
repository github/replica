-- A NULL start page alone cannot distinguish "never set" from "cleared in Hub".
ALTER TABLE "prototypes" ADD COLUMN "start_page_set_at" TIMESTAMPTZ(3);
ALTER TABLE "prototypes" ADD COLUMN "start_page_import_error" VARCHAR(500);

-- Only Hub saved start pages before `.prototype` imports, so keep each from being replaced.
UPDATE "prototypes" SET "start_page_set_at" = "updated_at" WHERE "start_page" IS NOT NULL;
