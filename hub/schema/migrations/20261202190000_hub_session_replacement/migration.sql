-- CreateTable
CREATE TABLE "hub_session_replacements" (
    "id" UUID NOT NULL,
    "previous_session_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "root_session_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hub_session_replacements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "hub_session_replacements_session_id_idx" ON "hub_session_replacements"("session_id");

-- CreateIndex
CREATE INDEX "hub_session_replacements_root_session_id_idx" ON "hub_session_replacements"("root_session_id");

-- CreateIndex
CREATE UNIQUE INDEX "hub_session_replacements_previous_session_id_session_id_key" ON "hub_session_replacements"("previous_session_id", "session_id");

-- AddForeignKey
ALTER TABLE "hub_session_replacements" ADD CONSTRAINT "hub_session_replacements_previous_session_id_fkey" FOREIGN KEY ("previous_session_id") REFERENCES "hub_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hub_session_replacements" ADD CONSTRAINT "hub_session_replacements_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "hub_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hub_session_replacements" ADD CONSTRAINT "hub_session_replacements_root_session_id_fkey" FOREIGN KEY ("root_session_id") REFERENCES "hub_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
