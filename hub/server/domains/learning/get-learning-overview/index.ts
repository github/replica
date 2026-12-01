import { access } from "node:fs/promises"
import { resolve } from "node:path"
import { z } from "zod"

import { runLearningCommand } from "../../../integrations/learning/run-learning-command/index.ts"
import { LearningCommandError } from "../../../integrations/learning/run-learning-command/errors.ts"
import { validatePrivateStorageRoot } from "../../../utils/validate-private-storage-root/index.ts"
import { learningStoreArguments } from "../learning-store-arguments/index.ts"
import { summarizeLearningEvidence } from "../summarize-learning-evidence/index.ts"
import { referenceSchema, resolveLearningReferences } from "../resolve-learning-references/index.ts"
import type { ReviewCommentLearningSource } from "../review-comment-learning-source/types.ts"
import type { AcceptedLearning, LearningSuggestion, RejectedLearning } from "../types.ts"

const decisionSchema = z
  .object({
    at: z.string().optional(),
    reason: z.string().optional(),
    by: z.object({ id: z.string().optional() }).loose().optional(),
  })
  .loose()
  .optional()
const memorySchema = z
  .object({
    withheld: z.boolean(),
    record: z
      .object({
        id: z.string().min(1),
        state: z.enum(["proposed", "accepted", "rejected", "retired"]),
        title: z.string().optional(),
        content: z.string().optional(),
        digest: z.string().optional(),
        reviewDigest: z.string().optional(),
        evidence: z.array(referenceSchema).optional(),
        contradictions: z.array(referenceSchema).optional(),
        support: z
          .object({
            distinctReviewers: z.number().int().nonnegative(),
            distinctPrototypes: z.number().int().nonnegative(),
          })
          .loose()
          .optional(),
        proposal: z
          .object({
            lifecycle: z
              .object({ targets: z.array(z.string()).optional() })
              .loose()
              .optional(),
          })
          .loose()
          .optional(),
        accepted: z
          .object({
            at: z.string().optional(),
            edited: z.boolean().optional(),
            by: z.object({ id: z.string().optional() }).loose().optional(),
          })
          .loose()
          .optional(),
        rejected: decisionSchema,
        retired: decisionSchema,
      })
      .loose(),
    status: z
      .object({
        recallEligible: z.boolean(),
        identityNeedsReview: z.boolean().optional(),
        superseded: z.boolean().optional(),
        problems: z.array(z.string()),
        conflicts: z.array(z.string()),
      })
      .loose(),
  })
  .loose()
const recallSchema = z
  .object({
    text: z.string(),
    memories: z.array(z.object({ id: z.string() }).loose()),
  })
  .loose()
const statusSchema = z
  .object({
    migrationRedactionFollowUps: z
      .object({
        memoriesNeedingRebuild: z.array(z.string().min(1)),
        exportsToFollowUp: z.array(
          z.object({ id: z.string().min(1), destination: z.string().min(1) }).loose(),
        ),
      })
      .optional(),
  })
  .loose()

function login(identity: string | undefined) {
  return identity?.replace(/^(?:github|human):/, "") || null
}

export async function getLearningOverview(input: {
  applicationRoot?: string
  cliPath: string
  evidenceSource?: Pick<ReviewCommentLearningSource, "resolveEvidence">
  learningDatabaseUrl?: string
  nodePath: string
  repositoryId: string
  repositoryScope: string
  root: string
  /** A Solo store in a local checkout, used in place of Hub's own. */
  soloDirectory?: string
  soloStoreKey?: string
  staticDirectories: string[]
  viewer: string
}) {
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
      return {
        loadError: null,
        administratorFollowUp: null,
        identityReviewCount: 0,
        suggestions: [],
        learnings: [],
        rejected: [],
        recall: { text: "", count: 0 },
      }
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
  const rawMemories = await runLearningCommand(["memories", ...commonArguments], commandOptions)
  const rawStatus = await runLearningCommand(
    ["status", "--follow-ups", ...commonArguments],
    commandOptions,
  )
  const rawRecall = await runLearningCommand(
    ["recall", "--preview", "--by", input.viewer, ...commonArguments],
    commandOptions,
  )
  const memories = z.array(memorySchema).parse(rawMemories)
  const followUps = statusSchema.parse(rawStatus).migrationRedactionFollowUps
  const recall = recallSchema.parse(rawRecall)
  const recalledIds = new Set(recall.memories.map((memory) => memory.id))
  const records = new Map(memories.map((item) => [item.record.id, item]))
  function replacementTargets(item: z.infer<typeof memorySchema>) {
    if (item.withheld) return []
    return (item.record.proposal?.lifecycle?.targets ?? []).map((id) => {
      const target = records.get(id)
      return { id, content: target?.withheld ? null : (target?.record.content ?? null) }
    })
  }
  const proposed = memories.filter(
    (item) =>
      item.record.state === "proposed" &&
      !item.withheld &&
      !item.status.identityNeedsReview &&
      item.status.problems.length === 0 &&
      item.status.conflicts.length === 0,
  )
  let loadError: string | null = null
  let administratorFollowUp: string | null = null
  if (followUps) {
    administratorFollowUp =
      [
        ...followUps.memoriesNeedingRebuild.map(
          (id) => `Rebuild learning ${id} because its evidence was removed.`,
        ),
        ...followUps.exportsToFollowUp.map(
          (item) =>
            `Follow up on export ${item.id} at ${item.destination}; it may contain removed text.`,
        ),
      ].join(" ") || null
  }
  const suggestions: LearningSuggestion[] = []
  if (proposed.length > 0 && !input.evidenceSource) {
    loadError = "Supporting evidence is not available yet, so Hub withheld learning suggestions."
  } else if (input.evidenceSource) {
    const prepared = proposed.map((item) => {
      if (!item.record.content || !item.record.reviewDigest) {
        throw new LearningCommandError(
          "unreadable_output",
          "replica-learning returned output Hub could not read.",
        )
      }
      const evidenceReferences = item.record.evidence ?? []
      const contradictionReferences = item.record.contradictions ?? []
      return {
        item,
        content: item.record.content,
        reviewDigest: item.record.reviewDigest,
        evidenceReferences,
        references: [...evidenceReferences, ...contradictionReferences],
      }
    })
    const references = prepared.flatMap((entry) => entry.references)
    const resolved = await resolveLearningReferences(references, {
      repositoryId: input.repositoryId,
      evidenceSource: input.evidenceSource,
      commonArguments,
      commandOptions,
    })
    let referenceOffset = 0
    for (const {
      item,
      content,
      reviewDigest,
      evidenceReferences,
      references: itemReferences,
    } of prepared) {
      const boundary = referenceOffset + evidenceReferences.length
      const evidence = resolved.slice(referenceOffset, boundary)
      const contradictions = resolved.slice(boundary, referenceOffset + itemReferences.length)
      const supportSummary = summarizeLearningEvidence(
        evidenceReferences,
        evidence,
        !!input.soloDirectory,
      )
      const opposingSummary = summarizeLearningEvidence(
        itemReferences.slice(evidenceReferences.length),
        contradictions,
        !!input.soloDirectory,
      )
      suggestions.push({
        ...(input.soloDirectory
          ? {
              sessions: { supporting: supportSummary.sessions, opposing: opposingSummary.sessions },
            }
          : {}),
        id: item.record.id,
        title: item.record.title ?? null,
        content,
        reviewDigest,
        support: item.record.support
          ? {
              reviewers: item.record.support.distinctReviewers,
              prototypes: item.record.support.distinctPrototypes,
            }
          : null,
        replaces: replacementTargets(item),
        evidence: evidence.flat(),
        otherEvidenceCount: supportSummary.unavailable,
        contradictions: contradictions.flat(),
        otherContradictionsCount: opposingSummary.unavailable,
      })
      referenceOffset += itemReferences.length
    }
  }
  const learnings: AcceptedLearning[] = memories
    .filter((item) => item.record.state === "accepted")
    .map((item) => ({
      id: item.record.id,
      title: item.withheld ? null : (item.record.title ?? null),
      content: item.withheld ? null : (item.record.content ?? null),
      digest: item.record.digest ?? null,
      acceptedBy: login(item.record.accepted?.by?.id),
      acceptedAt: item.record.accepted?.at ?? null,
      edited: item.record.accepted?.edited === true,
      status:
        item.status.problems.length > 0
          ? "damaged"
          : item.status.identityNeedsReview && !item.status.superseded
            ? "identity-review"
            : recalledIds.has(item.record.id)
              ? "recalled"
              : item.status.recallEligible
                ? "budget-excluded"
                : "not-recalled",
    }))
  const rejected: RejectedLearning[] = memories.flatMap((item) => {
    const { state } = item.record
    if (state !== "rejected" && state !== "retired") return []
    const decision = state === "rejected" ? item.record.rejected : item.record.retired
    return [
      {
        id: item.record.id,
        title: item.withheld ? null : (item.record.title ?? null),
        content: item.withheld ? null : (item.record.content ?? null),
        digest: item.record.digest ?? null,
        state,
        replaces: state === "rejected" ? replacementTargets(item) : [],
        decidedBy: login(decision?.by?.id),
        decidedAt: decision?.at ?? null,
        reason: item.withheld ? null : (decision?.reason ?? null),
      },
    ]
  })
  return {
    loadError,
    administratorFollowUp,
    identityReviewCount: memories.filter(
      (item) =>
        (item.record.state === "proposed" || item.record.state === "accepted") &&
        item.status.identityNeedsReview &&
        !item.status.superseded,
    ).length,
    suggestions,
    learnings,
    rejected,
    recall: { text: recall.text, count: recall.memories.length },
  }
}
