import { z } from "zod"

import { runLearningCommand } from "../../../integrations/learning/run-learning-command/index.ts"
import { learningStoreArguments } from "../learning-store-arguments/index.ts"
import { prepareLearningStore } from "../prepare-learning-store/index.ts"

const grantSchema = z.object({ id: z.string().min(1).max(255) }).loose()
const purposes = ["review", "instruction"] as const
const basis =
  "A repository administrator allowed Hub to learn from Pick & Polish notes agents send."

export async function changePickAndPolishConsent(input: {
  actor: string
  allowed: boolean
  cliPath: string
  grantId: string | null
  learningDatabaseUrl?: string
  nodePath: string
  repositoryId: string
  repositoryScope: string
  root: string
  signal?: AbortSignal
  staticDirectories: string[]
}) {
  const store = await prepareLearningStore({
    learningDatabaseUrl: input.learningDatabaseUrl,
    repositoryKey: input.repositoryId,
    repositoryScope: input.repositoryScope,
    root: input.root,
    staticDirectories: input.staticDirectories,
  })
  const options = {
    cliPath: input.cliPath,
    nodePath: input.nodePath,
    ...(input.learningDatabaseUrl ? { learningDatabaseUrl: input.learningDatabaseUrl } : {}),
    ...(input.signal ? { signal: input.signal } : {}),
  }
  const common = learningStoreArguments(store)
  const purposeArguments = purposes.flatMap((purpose) => ["--purpose", purpose])
  if (input.allowed) {
    const grant = grantSchema.parse(
      await runLearningCommand(
        [
          "grants",
          "add",
          ...purposeArguments,
          "--source",
          "agent_session",
          "--basis",
          basis,
          "--by",
          input.actor,
          ...common,
        ],
        options,
      ),
    )
    return grant.id
  }
  if (input.grantId) {
    await runLearningCommand(
      ["grants", "withdraw", input.grantId, ...purposeArguments, "--by", input.actor, ...common],
      options,
    )
  }
  return null
}
