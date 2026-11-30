import type { RequestHandler } from "express"
import { z } from "zod"

import { readLearningSession } from "../../read-learning-session/index.ts"
import { readLearningSessionDigest } from "../../read-learning-session-digest/index.ts"
import { respondLearningError } from "../../respond-learning-error/index.ts"
import type { LearningsRouteDependencies } from "../../types.ts"

const changeSchema = z
  .object({
    notes: z.boolean().optional(),
    reviewComments: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length === 1)

const denied = {
  code: "repository_administrator_required",
  error: "Repository administrator access is required.",
}

export function patch(dependencies: LearningsRouteDependencies): RequestHandler {
  return async (request, response, next) => {
    try {
      const repositoryId = z.uuid().safeParse(request.params.repositoryId)
      if (!repositoryId.success) {
        response
          .status(400)
          .json({ code: "invalid_repository", error: "Enter a valid repository address." })
        return
      }
      const change = changeSchema.safeParse(request.body)
      if (!change.success) {
        response.status(422).json({
          code: "invalid_learning_settings",
          error: "Choose one Learning setting to change at a time.",
        })
        return
      }
      const initial = await readLearningSession(request, dependencies)
      if (!initial) {
        response.status(403).json(denied)
        return
      }
      const repository = await dependencies.findRepository(initial, repositoryId.data)
      if (!repository) {
        response.status(404).json({ code: "repository_not_found", error: "Repository not found." })
        return
      }
      if (
        !(await dependencies.authorizeRepositoryAdministration({
          membershipId: initial.membershipId,
          repositoryId: repository.id,
        }))
      ) {
        await dependencies.auditRepositoryAdministrationDenial({
          actorMembershipId: initial.membershipId,
          operation: "learning_settings",
          repositoryId: repository.id,
        })
        response.status(403).json(denied)
        return
      }
      const sessionDigest = readLearningSessionDigest(request)
      if (!sessionDigest) {
        response.status(403).json(denied)
        return
      }
      const current = await readLearningSession(request, dependencies)
      if (!current || current.membershipId !== initial.membershipId) {
        response.status(403).json(denied)
        return
      }
      const updated = await dependencies.changeLearningSettings({
        repositoryId: repository.id,
        actor: `human:${current.login}`,
        actorMembershipId: current.membershipId,
        sessionDigest,
        ...change.data,
      })
      const latest = await readLearningSession(request, dependencies)
      if (
        !latest ||
        latest.membershipId !== current.membershipId ||
        !(await dependencies.authorizeRepositoryAdministration({
          membershipId: latest.membershipId,
          repositoryId: repository.id,
        }))
      ) {
        response.status(403).json(denied)
        return
      }
      response.json({ repository, ...updated })
    } catch (error) {
      if (!respondLearningError(response, error)) next(error)
    }
  }
}
