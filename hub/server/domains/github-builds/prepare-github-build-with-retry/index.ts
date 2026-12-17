import type { PrismaClient } from "../../../generated/prisma/client.ts"
import { classifyPrismaTransactionError } from "../../../integrations/prisma/classify-transaction-error/index.ts"
import { prepareGitHubBuild } from "../../../repositories/github-builds/prepare-github-build/index.ts"
import type {
  PrepareGitHubBuildInput,
  PreparedGitHubBuild,
} from "../../../repositories/github-builds/prepare-github-build/types.ts"

export async function prepareGitHubBuildWithRetry(
  database: PrismaClient,
  input: PrepareGitHubBuildInput,
): Promise<PreparedGitHubBuild> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prepareGitHubBuild(database, input)
    } catch (error) {
      if (attempt < 2 && classifyPrismaTransactionError(error) === "retryable") continue
      throw error
    }
  }
}
