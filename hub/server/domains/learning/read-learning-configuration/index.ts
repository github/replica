import { resolve } from "node:path"

import { validatePrivateStorageRoot } from "../../../utils/validate-private-storage-root/index.ts"
import { createCopilotCredentialProvider } from "../../copilot-credentials/create-copilot-credential-provider/index.ts"
import { LearningConfigurationError } from "../errors.ts"
import { readAutomaticLearningRunsEnabled } from "../read-automatic-learning-runs-enabled/index.ts"
import { readReviewCommentConsent } from "../read-review-comment-consent/index.ts"

export async function readLearningConfiguration(
  environment: NodeJS.ProcessEnv,
  applicationRoot = process.cwd(),
) {
  const automaticRuns = readAutomaticLearningRunsEnabled(environment)
  const reviewCommentConsent = readReviewCommentConsent(environment)
  const clientDirectory = environment.CLIENT_DIRECTORY?.trim()
  let root: string
  try {
    root = await validatePrivateStorageRoot(
      environment.REPLICA_LEARNING_ROOT ?? "storage/learning",
      {
        applicationRoot,
        excludedDirectories: clientDirectory ? [clientDirectory] : [],
        name: "REPLICA_LEARNING_ROOT",
        publicRoot: resolve(applicationRoot, "public"),
      },
    )
  } catch (error) {
    throw new LearningConfigurationError(
      error instanceof Error ? error.message : "REPLICA_LEARNING_ROOT is invalid.",
      { cause: error },
    )
  }
  const cliPath = resolve(
    applicationRoot,
    environment.REPLICA_LEARNING_CLI ?? "../packages/learning/bin/replica-learning.mjs",
  )
  const nodePath = environment.REPLICA_LEARNING_NODE?.trim() || process.execPath
  const learningDatabaseUrl = environment.REPLICA_LEARNING_DATABASE_URL?.trim() || undefined
  let copilotCredentialProvider
  try {
    copilotCredentialProvider = createCopilotCredentialProvider(environment)
  } catch (error) {
    throw new LearningConfigurationError(
      error instanceof Error ? error.message : "Copilot credential configuration is invalid.",
      { cause: error },
    )
  }
  return {
    automaticRuns,
    cliPath,
    copilotCredentialProvider,
    learningDatabaseUrl,
    nodePath,
    reviewCommentConsent,
    root,
    staticDirectories: [
      resolve(applicationRoot, "public"),
      ...(clientDirectory ? [resolve(clientDirectory)] : []),
    ],
  }
}
