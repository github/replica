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
  /** Build artifact storage, required unless draining. */
  artifacts?: ArtifactStorage
  exports: PublicShareExportStorage
  logger: Pick<Logger, "info" | "warn">
  /** While sharing is off, workers only write revocations and policy changes; they never copy. */
  drain?: boolean
}

/**
 * Brings one export link's storage up to date with its saved state: copies a pending share and
 * activates it, rewrites a changed policy such as a shortened deadline, or writes the revoked
 * policy of a revoked or failed link. Safe to run repeatedly.
 */
export async function synchronizePublicShareExport(
  { database, artifacts, exports, logger, drain = false }: PublicShareExportDependencies,
  shareLinkId: string,
) {
  const link = await findPublicShareExport(database, shareLinkId)
  if (!link || link.backend !== "export" || link.filesDeletedAt) return
  const revoked = link.revokedAt !== null
  const pending = !revoked && link.exportState === "pending"
  try {
    // A copy that cannot finish before its deadline fails, so it never goes live.
    if (pending && link.expiresAt <= new Date()) {
      await markPublicShareExportFailed(database, shareLinkId)
    } else if (pending && !drain) {
      if (!artifacts) throw new Error("Public share exports require Build artifact storage.")
      await copyPublicShareFiles(database, artifacts, exports, link)
    }
    const result = await publishPublicSharePolicy(database, exports, shareLinkId, {
      activate: !drain,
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
    // Recovery writes the failed link's revoked policy.
    if (failure.permanent && !revoked) await markPublicShareExportFailed(database, shareLinkId)
    throw failure
  }
}
