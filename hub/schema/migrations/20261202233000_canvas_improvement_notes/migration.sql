-- CreateTable
CREATE TABLE "improvement_notes" (
    "id" UUID NOT NULL,
    "prototype_id" UUID NOT NULL,
    "build_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "public_id" SERIAL NOT NULL,
    "local_id" UUID NOT NULL,
    "author_login" VARCHAR(200) NOT NULL,
    "author_name" VARCHAR(200),
    "revision" INTEGER NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "body" TEXT,
    "anchor" JSONB NOT NULL,
    "thread" JSONB,
    "deleted_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "improvement_notes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "improvement_notes_public_id_key" ON "improvement_notes"("public_id");

-- CreateIndex
CREATE INDEX "improvement_notes_prototype_id_created_at_idx" ON "improvement_notes"("prototype_id", "created_at");

-- CreateIndex
CREATE INDEX "improvement_notes_build_id_idx" ON "improvement_notes"("build_id");

-- CreateIndex
CREATE INDEX "improvement_notes_author_id_idx" ON "improvement_notes"("author_id");

-- CreateIndex
CREATE UNIQUE INDEX "improvement_notes_prototype_id_author_id_local_id_key" ON "improvement_notes"("prototype_id", "author_id", "local_id");

-- AddForeignKey
ALTER TABLE "improvement_notes" ADD CONSTRAINT "improvement_notes_prototype_id_fkey" FOREIGN KEY ("prototype_id") REFERENCES "prototypes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "improvement_notes" ADD CONSTRAINT "improvement_notes_build_id_prototype_id_fkey" FOREIGN KEY ("build_id", "prototype_id") REFERENCES "builds"("id", "prototype_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "improvement_notes" ADD CONSTRAINT "improvement_notes_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
