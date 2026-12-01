import { enqueuePublicShareExport } from "../../domains/public-sharing/enqueue-public-share-export/index.ts"
import { readPublicShareExportSettings } from "../../domains/public-sharing/read-public-share-export-settings/index.ts"
import { recoverPublicShareExports } from "../../domains/public-sharing/recover-public-share-exports/index.ts"
import { logger } from "../../integrations/pino/index.ts"

export async function recoverPublicShareExportsJob() {
  if (!readPublicShareExportSettings(process.env)) return
  const databaseUrl = process.env.DATABASE_URL
  if (!databaseUrl) throw new Error("Public share export recovery requires DATABASE_URL.")
  const { prisma } = await import("../../integrations/prisma/index.ts")
  await recoverPublicShareExports(prisma, (shareLinkIds) =>
    enqueuePublicShareExport({ databaseUrl, logger }, shareLinkIds),
  )
}
