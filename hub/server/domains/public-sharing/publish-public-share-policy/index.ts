import type { PrismaClient } from "../../../generated/prisma/client.ts"
import type { PublicShareExportStorage } from "../../../integrations/azure-blob/create-public-share-export-storage/types.ts"
import { findPublicShareExport } from "../../../repositories/public-sharing/find-public-share-export/index.ts"
import { getSharingSetting } from "../../../repositories/public-sharing/get-sharing-setting/index.ts"
import { markPublicSharePolicyWritten } from "../../../repositories/public-sharing/mark-public-share-policy-written/index.ts"
import { publicShareStorageKey } from "../../public-share-export/public-share-storage-key/index.ts"
import { publicSharePolicySchema } from "../../public-share-export/types.ts"
import { hostedPublicSharingSettingKey } from "../../../utils/public-sharing-setting-key/index.ts"

// A writer that loses a race rereads the link and writes again; a few rounds cover real contention.
const maximumRounds = 5

/**
 * Orders policies: a later revision wins, and at the same revision a revoked policy wins over an
 * active one. Some bulk revocations only advance the revision later, so the state must count too.
 */
function policyOrder(revision: number, revoked: boolean) {
  return revision * 2 + (revoked ? 1 : 0)
}

function storedOrder(metadata: Record<string, string>) {
  const revision = Number(metadata.revision)
  if (!Number.isSafeInteger(revision) || revision < 0) return -1
  return policyOrder(revision, metadata.state === "revoked")
}

/**
 * Writes policy.json from the saved link and confirms it for that exact revision.
 *
 * Every policy change advances the link's revision, and storage keeps the revision and state of
 * the policy it holds. A writer replaces the policy only while it is still the version it read and
 * ordered before the writer's own, so a slow writer can never replace a newer policy. Revocation
 * and failure are never undone and rank above an active policy of the same revision, so they
 * always win. A write that lands but is
 * not confirmed leaves the link's written revision behind, and recovery confirms it later.
 *
 * A pending export becomes active only when `activate` confirms that its files and manifest are
 * in place.
 */
export async function publishPublicSharePolicy(
  database: PrismaClient,
  storage: PublicShareExportStorage,
  shareLinkId: string,
  { activate = false }: { activate?: boolean } = {},
): Promise<"written" | "skipped" | "unavailable"> {
  let wrote = false
  for (let round = 0; round < maximumRounds; round++) {
    const link = await findPublicShareExport(database, shareLinkId)
    if (!link || link.backend !== "export") return "skipped"
    const key = publicShareStorageKey(link.publicId, { kind: "policy" })
    if (!key) return "skipped"
    if (link.filesDeletedAt) {
      // Cleanup finished while this writer was running; remove anything it recreated.
      if (wrote) await storage.delete(key)
      return "skipped"
    }
    const revoked = link.revokedAt !== null || link.exportState === "failed"
    if (
      !revoked &&
      !(link.exportState === "active" || (activate && link.exportState === "pending"))
    ) {
      return "skipped"
    }

    const current = await storage.head(key)
    if (current.status === "unavailable") return "unavailable"
    const stored = current.status === "ok" ? storedOrder(current.metadata) : null
    const order = policyOrder(link.policyRevision, revoked)
    if (stored !== null && stored > order) continue
    if (stored !== order) {
      const password = revoked ? null : (link.passwordHash ?? null)
      // Read after the link: changing the requirement advances these links' revisions, so a
      // requirement read here is at least as new as the revision being written.
      const passwordOptional =
        !revoked &&
        !password &&
        Boolean(
          (await getSharingSetting(database, hostedPublicSharingSettingKey))
            ?.optionalSharePasswords,
        )
      const policy = publicSharePolicySchema.parse({
        version: 1,
        shareId: link.publicId,
        state: revoked ? "revoked" : "active",
        expiresAt: link.expiresAt.toISOString(),
        password,
        ...(passwordOptional ? { passwordOptional: true } : {}),
      })
      const written = await storage.replace(
        key,
        Buffer.from(JSON.stringify(policy)),
        "application/json",
        {
          condition: current.status === "ok" ? { ifMatch: current.etag } : { ifNoneMatch: "*" },
          metadata: {
            revision: String(link.policyRevision),
            state: revoked ? "revoked" : "active",
          },
        },
      )
      if (written.status === "unavailable") return "unavailable"
      if (written.status === "condition-failed") continue
      wrote = true
    }
    if (
      await markPublicSharePolicyWritten(database, {
        id: link.id,
        revision: link.policyRevision,
        state: link.revokedAt ? "revoked" : link.exportState === "failed" ? "failed" : "active",
      })
    ) {
      return "written"
    }
  }
  if (wrote) {
    const link = await findPublicShareExport(database, shareLinkId)
    const key = link && publicShareStorageKey(link.publicId, { kind: "policy" })
    if (key && link.filesDeletedAt) await storage.delete(key)
  }
  return "unavailable"
}
