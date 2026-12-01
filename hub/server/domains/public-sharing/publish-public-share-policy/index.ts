import type { PrismaClient } from "../../../generated/prisma/client.ts"
import type { PublicShareExportStorage } from "../../../integrations/azure-blob/create-public-share-export-storage/types.ts"
import { findPublicShareExport } from "../../../repositories/public-sharing/find-public-share-export/index.ts"
import { markPublicSharePolicyWritten } from "../../../repositories/public-sharing/mark-public-share-policy-written/index.ts"
import { publicShareStorageKey } from "../../public-share-export/public-share-storage-key/index.ts"
import { publicSharePolicySchema } from "../../public-share-export/types.ts"

// A writer that loses a race rereads the link and writes again; a few rounds cover real contention.
const maximumRounds = 3

/**
 * Writes policy.json from the saved link and confirms it for that exact revision. Every writer
 * rereads after writing, so a policy written from an older revision is replaced. A pending export
 * becomes active only when `activate` confirms that its files and manifest are in place.
 */
export async function publishPublicSharePolicy(
  database: PrismaClient,
  storage: PublicShareExportStorage,
  shareLinkId: string,
  { activate = false }: { activate?: boolean } = {},
): Promise<"written" | "skipped" | "unavailable"> {
  for (let round = 0; round < maximumRounds; round++) {
    const link = await findPublicShareExport(database, shareLinkId)
    if (!link || link.backend !== "export" || link.filesDeletedAt) return "skipped"
    const revoked = link.revokedAt !== null
    if (
      !revoked &&
      !(link.exportState === "active" || (activate && link.exportState === "pending"))
    ) {
      return "skipped"
    }
    const policy = publicSharePolicySchema.parse({
      version: 1,
      shareId: link.publicId,
      state: revoked ? "revoked" : "active",
      expiresAt: link.expiresAt.toISOString(),
      password: revoked ? null : (link.passwordHash ?? null),
    })
    const key = publicShareStorageKey(link.publicId, { kind: "policy" })
    if (!key) return "skipped"
    const written = await storage.replace(
      key,
      Buffer.from(JSON.stringify(policy)),
      "application/json",
    )
    if (written.status !== "ok") return "unavailable"
    if (
      await markPublicSharePolicyWritten(database, {
        id: link.id,
        revision: link.policyRevision,
        revoked,
      })
    ) {
      return "written"
    }
  }
  return "unavailable"
}
