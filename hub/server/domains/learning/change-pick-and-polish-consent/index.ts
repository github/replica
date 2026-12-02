import { z } from "zod"

import { runLearningCommand } from "../../../integrations/learning/run-learning-command/index.ts"
import { learningStoreArguments } from "../learning-store-arguments/index.ts"
import { prepareLearningStore } from "../prepare-learning-store/index.ts"

const grantSchema = z.object({ id: z.string().min(1).max(255) }).loose()
const listedGrants = z.array(
  z.object({
    grant: grantSchema.extend({
      basis: z.string(),
      grantedBy: z.object({ kind: z.string() }),
      sources: z.array(z.string()),
    }),
    activePurposes: z.array(z.string()),
  }),
)
const purposes = ["review", "instruction"] as const
const basis =
  "A repository administrator allowed Hub to learn from Pick & polish notes agents send."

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
  // The package may have committed even if Hub never saved the returned ID.
  const managed = listedGrants
    .parse(await runLearningCommand(["grants", "list", ...common], options))
    .filter(
      ({ grant }) =>
        grant.basis === basis &&
        grant.grantedBy.kind === "human" &&
        grant.sources.length === 1 &&
        grant.sources[0] === "agent_session",
    )
  const usable = managed.filter(({ activePurposes }) =>
    purposes.every((purpose) => activePurposes.includes(purpose)),
  )
  const retained = input.allowed
    ? (usable.find(({ grant }) => grant.id === input.grantId) ?? usable[0])
    : undefined
  for (const { grant, activePurposes } of managed) {
    if (grant.id === retained?.grant.id) continue
    const ending = purposes.filter((purpose) => activePurposes.includes(purpose))
    if (ending.length) {
      await runLearningCommand(
        [
          "grants",
          "withdraw",
          grant.id,
          ...ending.flatMap((p) => ["--purpose", p]),
          "--by",
          input.actor,
          ...common,
        ],
        options,
      )
    }
  }
  if (retained) return retained.grant.id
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
  return null
}
