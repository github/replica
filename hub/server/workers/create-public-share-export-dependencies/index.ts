import { readPublicShareExportSettings } from "../../domains/public-sharing/read-public-share-export-settings/index.ts"
import type { PublicShareExportDependencies } from "../../domains/public-sharing/synchronize-public-share-export/index.ts"
import { logger } from "../../integrations/pino/index.ts"

/**
 * Returns export work dependencies, or undefined while public share exports are off with no
 * export storage. In drain mode, workers get no Build artifacts because they never copy.
 */
export async function createPublicShareExportDependencies(): Promise<
  PublicShareExportDependencies | undefined
> {
  const settings = readPublicShareExportSettings(process.env)
  if (!settings) return undefined
  const [{ createConfiguredArtifactStorage }, { createPublicShareExportStorage }, { prisma }] =
    await Promise.all([
      import("../../domains/artifacts/create-configured-artifact-storage/index.ts"),
      import("../../integrations/azure-blob/create-public-share-export-storage/index.ts"),
      import("../../integrations/prisma/index.ts"),
    ])
  return {
    database: prisma,
    exports: createPublicShareExportStorage(settings.storage),
    logger,
    ...(settings.mode === "enabled"
      ? { artifacts: await createConfiguredArtifactStorage(process.env) }
      : { drain: true }),
  }
}
