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
  LearningSettingsInput,
  LearningSettingsResponse,
  LearningSuggestionResponse,
  LearningsResponse,
  RejectedLearningResponse,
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

export const learningSuggestionResponseSchema = z
  .object({
    id: learningIdentifier,
    title: title.nullable(),
    content: guidance,
    reviewDigest: digest,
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
    edited: z.boolean(),
    status: z.enum(["recalled", "not-recalled", "budget-excluded", "damaged", "identity-review"]),
  })
  .strict() satisfies z.ZodType<AcceptedLearningResponse>

export const rejectedLearningResponseSchema = z
  .object({
    id: learningIdentifier,
    title: title.nullable(),
    content: z.string().nullable(),
    digest: digest.nullable(),
    state: z.enum(["rejected", "retired"]),
    replaces,
    decidedBy: z.string().nullable(),
    decidedAt: timestamp.nullable(),
    reason: z.string().nullable(),
  })
  .strict() satisfies z.ZodType<RejectedLearningResponse>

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

export const learningRunResponseSchema = z
  .object({
    id: identifier,
    startedAt: timestamp,
    startedBy: z.discriminatedUnion("type", [
      z.object({ type: z.literal("daily") }).strict(),
      z.object({ type: z.literal("user"), login: z.string().min(1) }).strict(),
      z.object({ type: z.literal("unknown") }).strict(),
    ]),
    state: z.enum(["queued", "running", "succeeded", "failed"]),
    result: learningRunResultSchema.nullable(),
    usage: z.object({ credits, requests: identifier }).strict().nullable(),
  })
  .strict() satisfies z.ZodType<LearningRunResponse>

const learningActivityDayResponseSchema = z
  .object({
    date: z.iso.date(),
    runState: z.enum(["succeeded", "failed"]),
    startedAt: timestamp,
    startedBy: z.object({ type: z.literal("agent") }).strict(),
    commentsAnalyzed: count,
    commentsTagged: count,
    suggestions: count,
  })
  .strict()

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
      loadError: z.string().min(1).nullable(),
      identityReviewCount: count,
      suggestions: z.array(learningSuggestionResponseSchema),
      learnings: z.array(acceptedLearningResponseSchema),
      rejected: z.array(rejectedLearningResponseSchema),
      recall: z.object({ text: z.string(), count }).strict(),
      runs: z.array(learningRunResponseSchema).max(10),
    })
    .strict(),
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
]) satisfies z.ZodType<LearningDecisionInput>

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
