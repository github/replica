-- AlterTable
ALTER TABLE "builds" ADD COLUMN     "superseded_by_branch_exclusion" BOOLEAN NOT NULL DEFAULT false;
