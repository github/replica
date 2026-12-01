import type { Logger } from "pino"

import type { PrismaClient } from "../../../generated/prisma/client.ts"
import type { PublicShareExportStorage } from "../../../integrations/azure-blob/create-public-share-export-storage/types.ts"
import { findPublicShareExport } from "../../../repositories/public-sharing/find-public-share-export/index.ts"
import { markPublicShareExportFailed } from "../../../repositories/public-sharing/mark-public-share-export-failed/index.ts"
import type { ArtifactStorage } from "../../artifacts/create-artifact-storage/types.ts"
import { copyPublicShareFiles } from "../copy-public-share-files/index.ts"
import { PublicShareExportError } from "../errors.ts"
import { publishPublicSharePolicy } from "../publish-public-share-policy/index.ts"

export interface PublicShareExportDependencies {
  database: PrismaClient
  artifacts: ArtifactStorage
  exports: PublicShareExportStorage
  logger: Pick<Logger, "info" | "warn">
}

/**
 * Brings one export link's storage up to date with its saved state: copies a pending share and
 * activates it, rewrites a changed policy, or writes the revoked policy. Safe to run repeatedly.
 */
export async function synchronizePublicShareExport(
  { database, artifacts, exports, logger }: PublicShareExportDependencies,
  shareLinkId: string,
) {
  const link = await findPublicShareExport(database, shareLinkId)
  if (!link || link.backend !== "export" || link.filesDeletedAt) return
  const revoked = link.revokedAt !== null
  // Expiry is enforced by the policy's deadline; cleanup deletes the files later.
  if (!revoked && (link.exportState === "failed" || link.expiresAt <= new Date())) return
  try {
    if (!revoked && link.exportState === "pending") {
      await copyPublicShareFiles(database, artifacts, exports, link)
    }
    const result = await publishPublicSharePolicy(database, exports, shareLinkId, {
      activate: true,
    })
    if (result === "unavailable") throw new PublicShareExportError("destination-unavailable")
    if (result === "written") {
      logger.info({ shareLinkId, revoked }, "Public share export policy written")
    }
  } catch (error) {
    const failure =
      error instanceof PublicShareExportError
        ? error
        : new PublicShareExportError("destination-unavailable")
    logger.warn(
      { shareLinkId, revoked, reason: failure.reason },
      "Public share export did not finish",
    )
    if (failure.permanent && !revoked) await markPublicShareExportFailed(database, shareLinkId)
    throw failure
  }
}
