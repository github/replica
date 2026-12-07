import type { PrismaClient } from "../../../generated/prisma/client.ts"
import type { GitHubReviewDirectory } from "../../../integrations/github/create-review-directory/types.ts"
import { readGitHubRepositoryAccessState } from "../../../repositories/github-repository-access-states/read-github-repository-access-state/index.ts"
import { getSharingSetting } from "../../../repositories/public-sharing/get-sharing-setting/index.ts"
import { revokeHostedCreatorLinks } from "../../../repositories/public-sharing/revoke-hosted-creator-links/index.ts"
import { updateSharingSetting } from "../../../repositories/public-sharing/update-sharing-setting/index.ts"
import { hostedPublicSharingSettingKey } from "../../../utils/public-sharing-setting-key/index.ts"
import { PublicSharingError } from "../errors.ts"
import { lockHostedSharingRevisions } from "../lock-hosted-sharing-approval/index.ts"

export function createReviewSharingDirectory(
  database: PrismaClient,
  directory: GitHubReviewDirectory,
): GitHubReviewDirectory {
  let retrying = Promise.resolve()

  return {
    ...directory,
    async canRead(repositoryId, login, githubId, signal, onDenied, verificationKey) {
      async function check() {
        signal?.throwIfAborted()
        const policy = await getSharingSetting(database, hostedPublicSharingSettingKey)
        const { revision: repositoryAccessRevision } =
          await readGitHubRepositoryAccessState(database)
        return directory.canRead(
          repositoryId,
          login,
          githubId,
          signal,
          async () => {
            signal?.throwIfAborted()
            if (policy?.publicSharingEnabled) {
              await database.$transaction(async (transaction) => {
                const current = await lockHostedSharingRevisions(transaction, {
                  policyRevision: policy.revision,
                  repositoryAccessRevision,
                })
                signal?.throwIfAborted()
                await updateSharingSetting(transaction, { id: current.id, enabled: true })
                await revokeHostedCreatorLinks(transaction, {
                  githubId,
                  githubRepositoryId: repositoryId,
                  revokedAt: new Date(),
                })
              })
            }
            await onDenied?.()
          },
          JSON.stringify([
            policy?.revision ?? null,
            repositoryAccessRevision,
            verificationKey ?? null,
          ]),
        )
      }

      let release: (() => void) | undefined
      try {
        for (let attempt = 0; ; attempt++) {
          try {
            return await check()
          } catch (error) {
            if (
              !(error instanceof PublicSharingError) ||
              error.code !== "policy_changed" ||
              attempt === 2
            ) {
              throw error
            }
            // Inbox checks start in parallel; serialize fresh checks after a revocation conflict.
            if (!release) {
              const previous = retrying
              retrying = new Promise<void>((resolve) => {
                release = resolve
              })
              await previous
            }
          }
        }
      } finally {
        release?.()
      }
    },
  }
}
