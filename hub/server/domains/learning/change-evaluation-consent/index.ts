import { z } from "zod"

import { runLearningCommand } from "../../../integrations/learning/run-learning-command/index.ts"
import { learningStoreArguments } from "../learning-store-arguments/index.ts"
import { prepareLearningStore } from "../prepare-learning-store/index.ts"

const addedGrantSchema = z.object({ id: z.string().min(1).max(255) }).loose()

const bases = {
  agent_screenshots:
    "A repository administrator allowed agents to take screenshots and Hub to analyze them.",
  hub_review_comments:
    "A repository administrator turned on automated evaluations of applied learnings.",
}

// Neither grant authorizes importing new evidence or sending guidance to agents.
const purposes = {
  agent_screenshots: ["evaluation"],
  hub_review_comments: ["evaluation"],
}

/**
 * Turns one repository consent on or off in its learning store: screenshots or the
 * review comments behind learnings an evaluator scores. The store keeps the
 * grant with who changed it, and refuses use once it is withdrawn, so Hub's own setting can
 * never allow more than the store does. Returns the active grant.
 */
export async function changeEvaluationConsent(input: {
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
  source: keyof typeof bases
  staticDirectories: string[]
}): Promise<string | null> {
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
  const purposeArguments = purposes[input.source].flatMap((purpose) => ["--purpose", purpose])
  // If a package write succeeded but the Hub transaction did not, retire that orphan.
  // Match our own single-purpose grants, never source-import grants or note consent.
  const managed = z
    .array(
      z.object({
        grant: addedGrantSchema.extend({
          basis: z.string(),
          purposes: z.array(z.string()),
          sources: z.array(z.string()),
          grantedBy: z.object({ kind: z.string() }),
        }),
        activePurposes: z.array(z.string()),
      }),
    )
    .parse(await runLearningCommand(["grants", "list", ...common], options))
    .filter(
      ({ grant, activePurposes }) =>
        grant.basis === bases[input.source] &&
        grant.grantedBy.kind === "human" &&
        grant.sources.length === 1 &&
        grant.sources[0] === input.source &&
        grant.purposes.length === 1 &&
        activePurposes.includes("evaluation"),
    )
  const retained = input.allowed
    ? managed.find(({ grant }) => grant.id === input.grantId)
    : undefined
  for (const { grant } of managed) {
    if (grant.id === retained?.grant.id) continue
    await runLearningCommand(
      ["grants", "withdraw", grant.id, ...purposeArguments, "--by", input.actor, ...common],
      options,
    )
  }
  if (retained) return retained.grant.id
  if (input.allowed) {
    const grant = addedGrantSchema.parse(
      await runLearningCommand(
        [
          "grants",
          "add",
          ...purposeArguments,
          ...(input.source === "agent_screenshots" ? ["--evidence-from", "now"] : []),
          "--source",
          input.source,
          "--basis",
          bases[input.source],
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
