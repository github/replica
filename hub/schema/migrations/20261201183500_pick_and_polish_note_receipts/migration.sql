-- CreateTable
CREATE TABLE "pick_and_polish_note_receipts" (
    "id" UUID NOT NULL,
    "repository_id" UUID NOT NULL,
    "receipt_id" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pick_and_polish_note_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "pick_and_polish_note_receipts_repository_id_receipt_id_key" ON "pick_and_polish_note_receipts"("repository_id", "receipt_id");

-- AddForeignKey
ALTER TABLE "pick_and_polish_note_receipts" ADD CONSTRAINT "pick_and_polish_note_receipts_repository_id_fkey" FOREIGN KEY ("repository_id") REFERENCES "repositories"("id") ON DELETE CASCADE ON UPDATE CASCADE;
