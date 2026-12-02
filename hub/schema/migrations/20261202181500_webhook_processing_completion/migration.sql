-- AlterTable
ALTER TABLE "github_webhook_deliveries" ADD COLUMN     "processing_complete" BOOLEAN NOT NULL DEFAULT true;
