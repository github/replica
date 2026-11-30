-- CreateTable
CREATE TABLE "pick_and_polish_note_receipts" (
    "repository_id" UUID NOT NULL,
    "receipt_id" VARCHAR(64) NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pick_and_polish_note_receipts_pkey" PRIMARY KEY ("repository_id", "receipt_id")
);

-- CreateIndex
CREATE INDEX "pick_and_polish_note_receipts_repository_id_received_at_idx" ON "pick_and_polish_note_receipts"("repository_id", "received_at");

-- AddForeignKey
ALTER TABLE "pick_and_polish_note_receipts" ADD CONSTRAINT "pick_and_polish_note_receipts_repository_id_fkey" FOREIGN KEY ("repository_id") REFERENCES "repositories"("id") ON DELETE CASCADE ON UPDATE CASCADE;
