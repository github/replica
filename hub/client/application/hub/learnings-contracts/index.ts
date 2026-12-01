import type { AppliedLearningsResponse, EvaluationSettingsResponse } from "./types"
import { z } from "zod"

import { recordIdentifierSchema, repositorySchema } from "@application/hub/contracts"
import {
  fitsLearningGuidanceLimit,
  guidanceLimitMessage,
} from "@utils/fits-learning-guidance-limit"

import type {
  AcceptedLearningResponse,
  LearningDecisionInput,
  LearningEvidenceResponse,
  LearningHistoryResponse,
  LearningMutationResponse,
  LearningRunResponse,
  LearningShareInput,
  LearningSettingsInput,
  LearningSettingsResponse,
  LearningSuggestionResponse,
  LearningsResponse,
  RejectedLearningResponse,
  SharedLearningResponse,
} from "./types"

const identifier = z.number().int().positive()
const count = z.number().int().nonnegative()
const timestamp = z.iso.datetime({ offset: true })
const credits = z.string().regex(/^\d+(?:\.\d+)?$/)
const digest = z.string().regex(/^sha256:[0-9a-f]{64}$/)
const learningIdentifier = z
  .string()
  .regex(/^[a-z0-9._~-]+$/i)
  .refine((value) => value !== "." && value !== "..")

export const learningEvidenceResponseSchema = z
  .object({
    eventId: z.string().min(1),
    commentId: identifier,
    body: z.string().nullable(),
    authorLogin: z.string().min(1),
    authorAvatarUrl: z.url().nullable(),
    prototypeId: recordIdentifierSchema,
    prototypeName: z.string().min(1),
    createdAt: timestamp,
  })
  .strict() satisfies z.ZodType<LearningEvidenceResponse>

const title = z.string().trim().min(1).max(120)
const guidance = z.string().trim().min(1).refine(fitsLearningGuidanceLimit, guidanceLimitMessage)
const replaces = z.array(
  z.object({ id: learningIdentifier, content: z.string().nullable() }).strict(),
)

const sessions = z.object({ supporting: count, opposing: count }).strict().optional()

export const learningSuggestionResponseSchema = z
  .object({
    id: learningIdentifier,
    title: title.nullable(),
    content: guidance,
    reviewDigest: digest,
    sessions,
    support: z.object({ reviewers: count, prototypes: count }).strict().nullable(),
    replaces,
    evidence: z.array(learningEvidenceResponseSchema),
    otherEvidenceCount: count,
    contradictions: z.array(learningEvidenceResponseSchema),
    otherContradictionsCount: count,
  })
  .strict() satisfies z.ZodType<LearningSuggestionResponse>

export const acceptedLearningResponseSchema = z
  .object({
    id: learningIdentifier,
    title: title.nullable(),
    content: z.string().nullable(),
    digest: digest.nullable(),
    acceptedBy: z.string().nullable(),
    acceptedAt: timestamp.nullable(),
    shared: z.boolean().optional(),
    edited: z.boolean(),
    shareable: z.boolean().optional(),
    status: z.enum(["recalled", "not-recalled", "budget-excluded", "damaged", "identity-review"]),
  })
  .strict() satisfies z.ZodType<AcceptedLearningResponse>

export const sharedLearningResponseSchema = z
  .object({
    id: learningIdentifier,
    title: title.nullable(),
    content: z.string().nullable(),
    source: z.string().min(1),
    sharedBy: z.string().nullable(),
    sharedAt: timestamp,
    status: z.enum(["recalled", "budget-excluded"]),
  })
  .strict() satisfies z.ZodType<SharedLearningResponse>

export const rejectedLearningResponseSchema = z
  .object({
    id: learningIdentifier,
    title: title.nullable(),
    content: z.string().nullable(),
    digest: digest.nullable(),
    shared: z.boolean().optional(),
    state: z.enum(["rejected", "retired"]),
    replaces,
    decidedBy: z.string().nullable(),
    decidedAt: timestamp.nullable(),
    reason: z.string().nullable(),
  })
  .strict() satisfies z.ZodType<RejectedLearningResponse>

const historyScreenshotSchema = z
  .object({ sha256: z.string().regex(/^[0-9a-f]{64}$/), route: z.string() })
  .strict()

const buildSchema = z
  .object({
    prototypeId: recordIdentifierSchema,
    prototypeName: z.string().min(1),
    number: identifier,
  })
  .strict()

const learningOutcomeResponseSchema = z
  .object({
    id: z.string().min(1),
    source: z.enum(["automated", "reviewer_confirmed"]),
    efficiency: z.number().int().min(1).max(4),
    followed: z.enum(["followed", "not_followed", "unclear"]),
    reasoning: z.string(),
    issue: z.string().nullable(),
    scoredAt: timestamp,
    build: buildSchema,
    before: historyScreenshotSchema.optional(),
    after: historyScreenshotSchema.optional(),
  })
  .strict()

const proposalId = z.string().regex(/^[a-z][a-z0-9]{1,15}_[A-Za-z0-9_-]{8,128}$/)

export const learningHistoryResponseSchema = z
  .object({
    decisions: z.array(
      z
        .object({
          version: identifier,
          state: z.enum(["proposed", "accepted", "rejected", "retired"]),
          change: z.enum(["proposed", "accepted", "edited", "reinstated", "rejected", "retired"]),
          by: z.string().nullable(),
          at: timestamp.nullable(),
          reason: z.string().nullable(),
        })
        .strict(),
    ),
    evidence: z.array(learningEvidenceResponseSchema),
    otherEvidenceCount: count,
    contradictions: z.array(learningEvidenceResponseSchema),
    otherContradictionsCount: count,
    updateNeedsMoreEvidence: z.boolean().optional(),
    sessions,
    outcomes: z.array(learningOutcomeResponseSchema),
    earlierGuidance: z.array(
      z
        .object({
          version: identifier,
          title: z.string().nullable(),
          content: z.string(),
          outcomes: z.array(learningOutcomeResponseSchema),
        })
        .strict(),
    ),
    updates: z.array(
      z
        .object({
          id: proposalId,
          issue: z.string(),
          title: z.string().nullable(),
          content: z.string(),
          reasoning: z.string(),
          support: z.array(buildSchema),
        })
        .strict(),
    ),
  })
  .strict() satisfies z.ZodType<LearningHistoryResponse>

const learningRunResultSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("succeeded"),
      commentsConsidered: count,
      commentsLabeled: count,
      commentsRemaining: count,
      suggestions: count,
      suggestionsRemaining: count,
    })
    .strict(),
  z.object({ type: z.literal("failed"), summary: z.string().min(1) }).strict(),
])

const runStarter = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("daily") }),
  z.strictObject({ type: z.literal("user"), login: z.string().min(1) }),
  z.strictObject({ type: z.literal("unknown") }),
])

export const learningRunResponseSchema = z
  .object({
    id: identifier,
    startedAt: timestamp,
    startedBy: runStarter,
    state: z.enum(["queued", "running", "succeeded", "failed"]),
    result: learningRunResultSchema.nullable(),
    usage: z.object({ credits, requests: identifier }).strict().nullable(),
  })
  .strict() satisfies z.ZodType<LearningRunResponse>

const activityCounts = {
  date: z.iso.date(),
  commentsAnalyzed: count,
  commentsTagged: count,
  suggestions: count,
}
const learningActivityDayResponseSchema = z.union([
  z.strictObject({
    ...activityCounts,
    runs: z.number().int().positive(),
    lastRun: z
      .strictObject({
        state: z.enum(["succeeded", "failed"]),
        startedAt: timestamp,
        startedBy: runStarter,
      })
      .optional(),
  }),
  z.strictObject({
    ...activityCounts,
    runState: z.enum(["succeeded", "failed"]),
    startedAt: timestamp,
    startedBy: z.strictObject({ type: z.literal("agent") }),
  }),
])

export const learningsResponseSchema = z.discriminatedUnion("accessDenied", [
  z
    .object({
      accessDenied: z.literal(true),
      repository: repositorySchema,
      capabilities: z
        .object({
          administerHub: z.boolean(),
          administerRepository: z.literal(false),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      accessDenied: z.literal(false),
      repository: repositorySchema,
      capabilities: z
        .object({
          administerHub: z.boolean(),
          administerRepository: z.boolean(),
        })
        .strict(),
      permissions: z
        .object({
          viewEvidence: z.boolean(),
          decide: z.boolean(),
          requestRun: z.boolean(),
          share: z.boolean().optional(),
        })
        .strict(),
      copilot: z.discriminatedUnion("state", [
        z
          .object({
            state: z.literal("connected"),
            connectedBy: z.string().nullable(),
          })
          .strict(),
        z.object({ state: z.literal("not-connected") }).strict(),
        z
          .object({
            state: z.literal("refused"),
            refusedAt: timestamp.nullable(),
          })
          .strict(),
      ]),
      automaticRunsEnabled: z.boolean(),
      solo: z.boolean(),
      localLearningSetupNeeded: z.boolean(),
      activity: z.array(learningActivityDayResponseSchema).max(366),
      today: z.iso.date(),
      usageCredits: credits.nullable(),
      runAvailable: z.boolean(),
      firstRunNeeded: z.boolean(),
      loadError: z.string().min(1).nullable(),
      identityReviewCount: count,
      suggestions: z.array(learningSuggestionResponseSchema),
      learnings: z.array(acceptedLearningResponseSchema),
      rejected: z.array(rejectedLearningResponseSchema),
      shared: z.array(sharedLearningResponseSchema).optional(),
      recall: z.object({ text: z.string(), count }).strict(),
      runs: z.array(learningRunResponseSchema).max(10),
    })
    .strict()
    .refine(
      ({ solo, activity, capabilities }) =>
        activity.every((day) =>
          "runs" in day ? !solo && (!day.lastRun || capabilities.administerRepository) : solo,
        ),
      { message: "The activity details do not match this repository access.", path: ["activity"] },
    ),
]) satisfies z.ZodType<LearningsResponse>

export const learningDecisionInputSchema = z.discriminatedUnion("decision", [
  z
    .object({
      decision: z.literal("accept"),
      digest,
      content: guidance.optional(),
    })
    .strict(),
  z
    .object({
      decision: z.literal("reject"),
      digest,
      reason: z.string().trim().min(1).max(500),
    })
    .strict(),
  z
    .object({
      decision: z.literal("retire"),
      reason: z.string().trim().min(1).max(500),
    })
    .strict(),
  z
    .object({
      decision: z.literal("edit"),
      digest,
      title: title.optional(),
      content: guidance.optional(),
      reason: z.string().trim().min(1).max(500),
    })
    .strict(),
  z
    .object({
      decision: z.literal("reinstate"),
      digest,
      reason: z.string().trim().min(1).max(500),
    })
    .strict(),
  z
    .object({
      decision: z.literal("apply_update"),
      proposalId,
      title: title.optional(),
      content: guidance.optional(),
      reason: z.string().trim().min(1).max(500),
    })
    .strict(),
  z
    .object({
      decision: z.literal("dismiss_update"),
      proposalId,
      reason: z.string().trim().min(1).max(500),
    })
    .strict(),
]) satisfies z.ZodType<LearningDecisionInput>

export const learningShareInputSchema = z.discriminatedUnion("shared", [
  z.object({ shared: z.literal(true), digest }).strict(),
  z.object({ shared: z.literal(false) }).strict(),
]) satisfies z.ZodType<LearningShareInput>

export const learningMutationResponseSchema = z
  .object({ notice: z.string().min(1) })
  .strict() satisfies z.ZodType<LearningMutationResponse>

const learningSettingsRecordSchema = z
  .object({
    allowed: z.boolean(),
    changedBy: z.string().min(1).nullable(),
    changedAt: timestamp.nullable(),
  })
  .strict()

export const learningSettingsResponseSchema = z
  .object({
    repository: repositorySchema,
    notes: learningSettingsRecordSchema,
    reviewComments: learningSettingsRecordSchema,
  })
  .strict() satisfies z.ZodType<LearningSettingsResponse>

export const learningSettingsInputSchema = z
  .object({
    notes: z.boolean().optional(),
    reviewComments: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0) satisfies z.ZodType<LearningSettingsInput>

const appliedScreenshotSchema = z
  .object({ sha256: z.string().regex(/^[0-9a-f]{64}$/), route: z.string() })
  .strict()

export const appliedLearningsResponseSchema = z
  .object({
    learnings: z.array(
      z
        .object({
          id: z.string().min(1),
          title: z.string().nullable(),
          version: identifier.nullable(),
          before: appliedScreenshotSchema.optional(),
          after: appliedScreenshotSchema.optional(),
        })
        .strict(),
    ),
  })
  .strict() satisfies z.ZodType<AppliedLearningsResponse>

export const evaluationSettingsResponseSchema = z
  .object({
    repository: z
      .object({
        id: recordIdentifierSchema,
        nameWithOwner: z.string().min(1),
        defaultBranch: z.string().min(1),
      })
      .strict(),
    monthlyBudgetCredits: credits,
    usedCredits: credits,
    enabled: z.boolean(),
    screenshots: z
      .object({
        allowed: z.boolean(),
        changedBy: z.string().min(1).nullable(),
        changedAt: timestamp.nullable(),
      })
      .strict(),
    notes: z
      .object({
        allowed: z.boolean(),
        changedBy: z.string().min(1).nullable(),
        changedAt: timestamp.nullable(),
      })
      .strict(),
    reviewComments: z
      .object({
        allowed: z.boolean(),
        changedBy: z.string().min(1).nullable(),
        changedAt: timestamp.nullable(),
      })
      .strict(),
    permissions: z.object({ changeBudget: z.boolean(), changeRepository: z.boolean() }).strict(),
  })
  .strict() satisfies z.ZodType<EvaluationSettingsResponse>
