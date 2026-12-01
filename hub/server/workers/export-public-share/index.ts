import { UnrecoverableError } from "bullmq"

import { synchronizePublicShareExport } from "../../domains/public-sharing/synchronize-public-share-export/index.ts"
import { createPublicShareExportDependencies } from "../create-public-share-export-dependencies/index.ts"

export async function exportPublicShare({ shareLinkId }: { shareLinkId: string }) {
  const dependencies = await createPublicShareExportDependencies()
  if (!dependencies) throw new UnrecoverableError("Public share exports are not configured.")
  await synchronizePublicShareExport(dependencies, shareLinkId)
}
