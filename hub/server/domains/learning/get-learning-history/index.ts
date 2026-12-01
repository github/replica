import { access } from "node:fs/promises"
import { resolve } from "node:path"
import { isDeepStrictEqual } from "node:util"
import { z } from "zod"

import { runLearningCommand } from "../../../integrations/learning/run-learning-command/index.ts"
import { LearningCommandError } from "../../../integrations/learning/run-learning-command/errors.ts"
import { validatePrivateStorageRoot } from "../../../utils/validate-private-storage-root/index.ts"
import { learningStoreArguments } from "../learning-store-arguments/index.ts"
import { learningIdSchema } from "../learning-id/index.ts"
import { summarizeLearningEvidence } from "../summarize-learning-evidence/index.ts"
import { referenceSchema, resolveLearningReferences } from "../resolve-learning-references/index.ts"
import type { ReviewCommentLearningSource } from "../review-comment-learning-source/types.ts"
import type {
  EarlierLearningGuidance,
  ReportedLearningOutcome,
  LearningUpdateSuggestion,
  LearningDecisionRecord,
  LearningEvidence,
} from "../types.ts"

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
    version: z.number().int().positive().optional(),
    state: z.enum(["proposed", "accepted", "rejected", "retired"]).optional(),
    contentDigest: z.string().optional(),
    title: z.string().optional(),
    content: z.string().optional(),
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

const screenshotSchema = z
  .object({
    sha256: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    route: z.string(),
    consentGrantId: z.string().optional(),
  })
  .loose()
const outcomesSchema = z
  .object({
    outcomes: z.array(
      z
        .object({
          id: z.string().min(1),
          usedLearningId: z.string().min(1),
          version: z.number().int().positive(),
          inputs: z.array(z.string()),
          commitSha: z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/),
          prototypeId: z.string().optional(),
          efficiency: z.number().int().min(1).max(4),
          followed: z.enum(["followed", "not_followed", "unclear"]),
          reasoning: z.string(),
          issue: z.string().optional(),
          scoredAt: z.string().min(1),
          before: screenshotSchema.optional(),
          after: screenshotSchema.optional(),
        })
        .loose(),
    ),
  })
  .loose()
const updatesSchema = z
  .object({
    updates: z.array(
      z
        .object({
          id: z.string().min(1),
          state: z.string(),
          // The package leaves out wording whose scores may no longer be read.
          issue: z.string().optional(),
          title: z.string().optional(),
          content: z.string().optional(),
          reasoning: z.string().optional(),
          support: z.array(z.string()),
        })
        .loose(),
    ),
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
    // Damaged versions may have no trustworthy version number or state.
    if (!version.version || !version.state) {
      previous = version
      continue
    }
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
          previous?.state === "rejected" ||
          previous?.state === "retired" ||
          accepted?.decision === "reinstate"
            ? "reinstated"
            : accepted?.decision === "edit"
              ? "edited"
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
  sessions?: { supporting: number; opposing: number }
  reviewableUpdate: boolean
  decisions: LearningDecisionRecord[]
  outcomes: ReportedLearningOutcome[]
  earlierGuidance: EarlierLearningGuidance<ReportedLearningOutcome>[]
  updates: LearningUpdateSuggestion<ReportedLearningOutcome>[]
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
  const versions = shown.versions ?? []
  const history = decisions(versions)
  const readable =
    !shown.withheld &&
    !versions.at(-1)?.withheld &&
    !!versions.at(-1)?.contentDigest &&
    versions.some((version) => version.state === "accepted" && !version.withheld)
  const scored = !readable
    ? []
    : outcomesSchema
        .parse(
          await runLearningCommand(
            ["outcomes", input.learningId, ...commonArguments],
            commandOptions,
          ),
        )
        .outcomes.filter(
          (score) => !score.inputs.includes("screenshots") || score.before || score.after,
        )
  const wording = versions.at(-1)?.contentDigest
  const outcomes = wording ? outcomesOf(scored, versions, wording) : []
  const earlierGuidance = !readable || !wording ? [] : earlier(scored, versions, wording)
  // Only an accepted learning can take new wording, so other states never show one.
  const updates =
    !readable || versions.at(-1)?.state !== "accepted"
      ? []
      : updatesSchema
          .parse(
            await runLearningCommand(
              ["updates", input.learningId, ...commonArguments],
              commandOptions,
            ),
          )
          .updates.flatMap((update) => {
            // Hub checks each supporting score before showing the wording, so a score
            // it cannot read leaves the suggestion unchecked and hidden.
            const support = update.support.map((id) => scored.find((score) => score.id === id))
            return update.state === "open" &&
              update.support.length > 0 &&
              update.issue !== undefined &&
              update.content !== undefined &&
              update.reasoning !== undefined &&
              support.every((score) => score !== undefined)
              ? [
                  {
                    id: update.id,
                    issue: update.issue,
                    title: update.title ?? null,
                    content: update.content,
                    reasoning: update.reasoning,
                    support: support.map(reported),
                  },
                ]
              : []
          })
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
  const supportSummary = summarizeLearningEvidence(supporting, evidence, !!input.soloDirectory)
  const opposingSummary = summarizeLearningEvidence(opposing, contradictions, !!input.soloDirectory)
  return {
    ...(input.soloDirectory
      ? { sessions: { supporting: supportSummary.sessions, opposing: opposingSummary.sessions } }
      : {}),
    outcomes,
    earlierGuidance,
    updates,
    reviewableUpdate: readable && versions.at(-1)?.state === "accepted",
    decisions: history,
    evidence: evidence.flat(),
    otherEvidenceCount: supportSummary.unavailable,
    contradictions: contradictions.flat(),
    otherContradictionsCount: opposingSummary.unavailable,
  }
}

// Each wording agents were given before the current one, newest first, so people can
// compare how older guidance was scored with the guidance agents get now.
function earlier(
  outcomes: z.infer<typeof outcomesSchema>["outcomes"],
  versions: z.infer<typeof versionSchema>[],
  current: string,
): EarlierLearningGuidance<ReportedLearningOutcome>[] {
  const latest = new Map<string, z.infer<typeof versionSchema>>()
  for (const version of versions) {
    // Proposed wording that was changed before approval never reached agents.
    if (
      version.state === "accepted" &&
      version.contentDigest &&
      version.contentDigest !== current
    ) {
      // Moving a repeated wording to the end keeps the list ordered by its last use.
      latest.delete(version.contentDigest)
      latest.set(version.contentDigest, version)
    }
  }
  return [...latest.entries()].reverse().flatMap(([wording, version]) =>
    version.version === undefined || version.withheld || version.content === undefined
      ? []
      : [
          {
            version: version.version,
            title: version.title ?? null,
            content: version.content,
            outcomes: outcomesOf(outcomes, versions, wording),
          },
        ],
  )
}

// Scores of other wording say nothing about this guidance. Retiring and reinstating add
// versions with the same wording, so match the wording, not the number.
function outcomesOf(
  outcomes: z.infer<typeof outcomesSchema>["outcomes"],
  versions: z.infer<typeof versionSchema>[],
  wording: string,
): ReportedLearningOutcome[] {
  const current = new Set(
    versions
      .filter((entry) => !entry.withheld && entry.contentDigest === wording)
      .map((entry) => entry.version),
  )
  const matching = outcomes.filter((outcome) => current.has(outcome.version))
  // A reviewer's confirmation scores the same use again. The newer score replaces the
  // earlier one so the use isn't counted twice.
  const last = new Map(matching.map((outcome, index) => [outcome.usedLearningId, index]))
  return matching
    .filter((outcome, index) => last.get(outcome.usedLearningId) === index)
    .map(reported)
}

function reported(
  outcome: z.infer<typeof outcomesSchema>["outcomes"][number],
): ReportedLearningOutcome {
  return {
    id: outcome.id,
    source: outcome.inputs.includes("reviewer_verification") ? "reviewer_confirmed" : "automated",
    commitSha: outcome.commitSha,
    prototypeId: outcome.prototypeId ?? null,
    efficiency: outcome.efficiency,
    followed: outcome.followed,
    reasoning: outcome.reasoning,
    issue: outcome.issue ?? null,
    scoredAt: outcome.scoredAt,
    ...(outcome.before ? { before: screenshot(outcome.before) } : {}),
    ...(outcome.after ? { after: screenshot(outcome.after) } : {}),
  }
}

function screenshot(value: z.infer<typeof screenshotSchema>) {
  return {
    sha256: value.sha256.slice("sha256:".length),
    route: value.route,
    ...(value.consentGrantId ? { consentGrantId: value.consentGrantId } : {}),
  }
}
