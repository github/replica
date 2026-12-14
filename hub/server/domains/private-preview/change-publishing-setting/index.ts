import { randomUUID } from "node:crypto"

import type { PrismaClient } from "../../../generated/prisma/client.ts"
import { lockAdministratorHubSession } from "../../../repositories/hub-sessions/lock-administrator-hub-session/index.ts"
import { getPrivatePreviewPublishing } from "../../../repositories/private-preview-settings/get-private-preview-publishing/index.ts"
import { lockPrivatePreviewPublishing } from "../../../repositories/private-preview-settings/lock-private-preview-publishing/index.ts"
import { savePrivatePreviewPublishing } from "../../../repositories/private-preview-settings/save-private-preview-publishing/index.ts"
import { createSecurityAudit } from "../../../repositories/security-audits/create-security-audit/index.ts"
import { isPublishingEnabled } from "../is-publishing-enabled/index.ts"

/**
 * Saves an administrator's switch for one connected GitHub repository and audits a change.
 * The administrator's session and the repository stay locked until the change commits.
 */
export function changePublishingSetting(
  database: Pick<PrismaClient, "$transaction">,
  defaultRepositoryIds: readonly string[],
  input: {
    repositoryId: string
    enabled: boolean
    actorMembershipId: string
    sessionDigest: string
  },
) {
  return database.$transaction(async (transaction) => {
    const session = await lockAdministratorHubSession(transaction, input.sessionDigest)
    if (session?.membershipId !== input.actorMembershipId) return "forbidden" as const
    const repository = await lockPrivatePreviewPublishing(transaction, input.repositoryId)
    if (!repository) return "not_found" as const
    // Read after the lock so a change committed by another administrator is seen.
    const publishingEnabled = await getPrivatePreviewPublishing(transaction, repository.id)
    const changed =
      isPublishingEnabled(
        { githubRepositoryId: repository.githubRepositoryId, publishingEnabled },
        defaultRepositoryIds,
      ) !== input.enabled
    await savePrivatePreviewPublishing(transaction, {
      repositoryId: repository.id,
      publishingEnabled: input.enabled,
      changedByMembershipId: input.actorMembershipId,
    })
    if (changed) {
      await createSecurityAudit(transaction, {
        id: randomUUID(),
        type: "private_preview_publishing_changed",
        actorMembershipId: input.actorMembershipId,
        repositoryId: repository.id,
        enabled: input.enabled,
      })
    }
    return "saved" as const
  })
}
