import type { RequestHandler } from "express"
import { z } from "zod"

import { learningIdSchema } from "../../../../../domains/learning/learning-id/index.ts"
import { readLearningSession } from "../../read-learning-session/index.ts"
import { readLearningSessionDigest } from "../../read-learning-session-digest/index.ts"
import { respondLearningError } from "../../respond-learning-error/index.ts"
import type { LearningsRouteDependencies } from "../../types.ts"

const digest = z.string().regex(/^sha256:[0-9a-f]{64}$/)
// JSON Schema measures Solo guidance in Unicode characters, not UTF-16 code units.
const guidance = z
  .string()
  .trim()
  .min(1)
  .refine((value) => Array.from(value).length <= 4000)
const proposalId = z.string().regex(/^[a-z][a-z0-9]{1,15}_[A-Za-z0-9_-]{8,128}$/)
const decisionSchema = z.discriminatedUnion("decision", [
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
      title: z.string().trim().min(1).max(120).optional(),
      content: guidance.optional(),
      reason: z.string().trim().min(1).max(500),
    })
    .strict()
    .refine((value) => value.title !== undefined || value.content !== undefined),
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
      title: z.string().trim().min(1).max(120).optional(),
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
])
export function post(dependencies: LearningsRouteDependencies): RequestHandler {
  return async (request, response, next) => {
    try {
      const repositoryId = z.uuid().safeParse(request.params.repositoryId)
      const learningId = learningIdSchema.safeParse(request.params.learningId)
      if (!repositoryId.success || !learningId.success) {
        response.status(400).json({
          code: "invalid_learning_address",
          error: "Enter a valid learning address.",
        })
        return
      }
      const decision = decisionSchema.safeParse(request.body)
      if (!decision.success) {
        response.status(422).json({
          code: "invalid_learning_decision",
          error: "Review the learning decision and try again.",
        })
        return
      }
      const initial = await readLearningSession(request, dependencies)
      if (!initial) {
        response.status(403).json({
          code: "repository_administrator_required",
          error: "Repository administrator access is required.",
        })
        return
      }
      if (!(await dependencies.findRepository(initial, repositoryId.data))) {
        response.status(404).json({ code: "repository_not_found", error: "Repository not found." })
        return
      }
      if (
        !(await dependencies.authorizeRepositoryAdministration({
          membershipId: initial.membershipId,
          repositoryId: repositoryId.data,
        }))
      ) {
        await dependencies.auditRepositoryAdministrationDenial({
          actorMembershipId: initial.membershipId,
          operation: "learning_decision",
          repositoryId: repositoryId.data,
        })
        response.status(403).json({
          code: "repository_administrator_required",
          error: "Repository administrator access is required.",
        })
        return
      }
      const current = await readLearningSession(request, dependencies)
      if (!current || current.membershipId !== initial.membershipId) {
        response.status(403).json({
          code: "repository_administrator_required",
          error: "Repository administrator access is required.",
        })
        return
      }
      if (!(await dependencies.findRepository(current, repositoryId.data))) {
        response.status(404).json({ code: "repository_not_found", error: "Repository not found." })
        return
      }
      if (
        !(await dependencies.authorizeRepositoryAdministration({
          membershipId: current.membershipId,
          repositoryId: repositoryId.data,
        }))
      ) {
        await dependencies.auditRepositoryAdministrationDenial({
          actorMembershipId: current.membershipId,
          operation: "learning_decision",
          repositoryId: repositoryId.data,
        })
        response.status(403).json({
          code: "repository_administrator_required",
          error: "Repository administrator access is required.",
        })
        return
      }
      const sessionDigest = readLearningSessionDigest(request)
      if (!sessionDigest) {
        response.status(403).json({
          code: "repository_administrator_required",
          error: "Repository administrator access is required.",
        })
        return
      }
      response.json(
        await dependencies.decide({
          repositoryId: repositoryId.data,
          learningId: learningId.data,
          actor: `human:${current.login}`,
          actorMembershipId: current.membershipId,
          decision: decision.data,
          sessionDigest,
        }),
      )
    } catch (error) {
      if (!respondLearningError(response, error)) next(error)
    }
  }
}
