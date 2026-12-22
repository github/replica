import { Prisma, type PrismaClient } from "../../../generated/prisma/client.ts"
import { classifyPrismaTransactionError } from "../../../integrations/prisma/classify-transaction-error/index.ts"
import { prepareGitHubBuild } from "../../../repositories/github-builds/prepare-github-build/index.ts"
import type {
  PrepareGitHubBuildInput,
  PreparedGitHubBuild,
} from "../../../repositories/github-builds/prepare-github-build/types.ts"
import { prototypeBranchDeletionTimeoutMs } from "../../../repositories/prototypes/lock-prototype-branch-lifecycle/constants.ts"
import { lockPrototypeBranchLifecycle } from "../../../repositories/prototypes/lock-prototype-branch-lifecycle/index.ts"

export async function prepareGitHubBuildWithRetry(
  database: PrismaClient,
  input: PrepareGitHubBuildInput,
): Promise<PreparedGitHubBuild> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await database.$transaction(
        async (transaction) => {
          await lockPrototypeBranchLifecycle(transaction, {
            repositoryScope: `github:${input.githubRepositoryId}`,
            branchName: input.branchName,
          })
          return prepareGitHubBuild(transaction, input)
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          // A same-branch deletion can hold the lock through GitHub's requests.
          timeout: prototypeBranchDeletionTimeoutMs + 5_000,
        },
      )
    } catch (error) {
      if (attempt < 2 && classifyPrismaTransactionError(error) === "retryable") continue
      throw error
    }
  }
}
