import { access } from "node:fs/promises"
import { resolve } from "node:path"
import { isDeepStrictEqual } from "node:util"
import { z } from "zod"

import { runLearningCommand } from "../../../integrations/learning/run-learning-command/index.ts"
import { LearningCommandError } from "../../../integrations/learning/run-learning-command/errors.ts"
import { validatePrivateStorageRoot } from "../../../utils/validate-private-storage-root/index.ts"
import { learningStoreArguments } from "../learning-store-arguments/index.ts"
import { learningIdSchema } from "../learning-id/index.ts"
import { referenceSchema, resolveLearningReferences } from "../resolve-learning-references/index.ts"
import type { ReviewCommentLearningSource } from "../review-comment-learning-source/types.ts"
import type { LearningDecisionRecord, LearningEvidence } from "../types.ts"

const decisionSchema = z
  .object({
    at: z.string().optional(),
    reason: z.string().optional(),
    note: z.string().optional(),
    decision: z.string().optional(),
    by: z.object({ id: z.string().optional() }).loose().optional(),
  })
  .loose()
  .optional()
const versionSchema = z
  .object({
    version: z.number().int().positive(),
    state: z.enum(["proposed", "accepted", "rejected", "retired"]),
    withheld: z.literal(true).optional(),
    updatedAt: z.string().optional(),
    proposal: z
      .object({
        proposedAt: z.string().optional(),
        proposedBy: z.object({ id: z.string().optional() }).loose().optional(),
      })
      .loose()
      .optional(),
    accepted: decisionSchema,
    rejected: decisionSchema,
    retired: decisionSchema,
  })
  .loose()
const showSchema = z
  .object({
    withheld: z.boolean(),
    record: z
      .object({
        evidence: z.array(referenceSchema).optional(),
        contradictions: z.array(referenceSchema).optional(),
      })
      .loose(),
    versions: z.array(versionSchema).optional(),
  })
  .loose()

function login(identity: string | undefined) {
  return identity?.replace(/^(?:github|human):/, "") || null
}

/**
 * A replacement can carry an earlier edit forward. Only a new acceptance decision
 * belongs in the history.
 */
function decisions(versions: z.infer<typeof versionSchema>[]) {
  const result: LearningDecisionRecord[] = []
  let previous: z.infer<typeof versionSchema> | undefined
  for (const version of versions) {
    const accepted = version.accepted
    if (version.state === "proposed" && !previous) {
      result.push({
        version: version.version,
        state: "proposed",
        change: "proposed",
        by: login(version.proposal?.proposedBy?.id),
        at: version.proposal?.proposedAt ?? version.updatedAt ?? null,
        reason: null,
      })
    } else if (
      version.state === "accepted" &&
      (previous?.state !== "accepted" ||
        (accepted?.decision === "edit" && !isDeepStrictEqual(accepted, previous.accepted)))
    ) {
      result.push({
        version: version.version,
        state: "accepted",
        change:
          accepted?.decision === "edit"
            ? "edited"
            : accepted?.decision === "reinstate"
              ? "reinstated"
              : "accepted",
        by: login(accepted?.by?.id),
        at: accepted?.at ?? version.updatedAt ?? null,
        reason: version.withheld ? null : (accepted?.note ?? null),
      })
    } else if (
      (version.state === "rejected" || version.state === "retired") &&
      previous?.state !== version.state
    ) {
      const decision = version.state === "rejected" ? version.rejected : version.retired
      result.push({
        version: version.version,
        state: version.state,
        change: version.state,
        by: login(decision?.by?.id),
        at: decision?.at ?? version.updatedAt ?? null,
        reason: version.withheld ? null : (decision?.reason ?? null),
      })
    }
    previous = version
  }
  return result
}

/**
 * Reads one learning's decisions and supporting evidence for its detail page. Hub reads
 * full history only here, so listing the library stays cheap.
 */
export async function getLearningHistory(input: {
  applicationRoot?: string
  cliPath: string
  evidenceSource?: Pick<ReviewCommentLearningSource, "resolveEvidence">
  learningDatabaseUrl?: string
  learningId: string
  nodePath: string
  repositoryId: string
  repositoryScope: string
  root: string
  /** A Solo store in a local checkout, used in place of Hub's own. */
  soloDirectory?: string
  soloStoreKey?: string
  staticDirectories: string[]
}): Promise<{
  decisions: LearningDecisionRecord[]
  evidence: LearningEvidence[]
  otherEvidenceCount: number
  contradictions: LearningEvidence[]
  otherContradictionsCount: number
}> {
  if (!learningIdSchema.safeParse(input.learningId).success)
    throw new LearningCommandError("invalid_input", "The learning ID is invalid.")
  const applicationRoot = input.applicationRoot ?? process.cwd()
  const directory =
    input.soloDirectory ??
    (await validatePrivateStorageRoot(resolve(input.root, "repositories", input.repositoryId), {
      applicationRoot,
      excludedDirectories: input.staticDirectories,
      name: "REPLICA_LEARNING_ROOT",
      publicRoot: resolve(applicationRoot, "public"),
    }))
  if (!input.learningDatabaseUrl) {
    try {
      await access(resolve(directory, "config.json"))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
      throw new LearningCommandError("not_found", "That learning no longer exists.")
    }
  }
  const commandOptions = {
    cliPath: input.cliPath,
    nodePath: input.nodePath,
    ...(input.learningDatabaseUrl ? { learningDatabaseUrl: input.learningDatabaseUrl } : {}),
  }
  const commonArguments = learningStoreArguments({
    directory,
    repositoryId: input.soloDirectory ? undefined : input.repositoryId,
    repositoryScope: input.repositoryScope,
    soloStoreKey: input.soloStoreKey,
  })
  const shown = showSchema.parse(
    await runLearningCommand(
      ["show", input.learningId, "--history", ...commonArguments],
      commandOptions,
    ),
  )
  const history = decisions(shown.versions ?? [])
  const supporting = shown.withheld ? [] : (shown.record.evidence ?? [])
  const opposing = shown.withheld ? [] : (shown.record.contradictions ?? [])
  const resolved = await resolveLearningReferences([...supporting, ...opposing], {
    repositoryId: input.repositoryId,
    evidenceSource: input.evidenceSource,
    commonArguments,
    commandOptions,
  })
  const evidence = resolved.slice(0, supporting.length)
  const contradictions = resolved.slice(supporting.length)
  return {
    decisions: history,
    evidence: evidence.flat(),
    otherEvidenceCount: evidence.filter((items) => items.length === 0).length,
    contradictions: contradictions.flat(),
    otherContradictionsCount: contradictions.filter((items) => items.length === 0).length,
  }
}
