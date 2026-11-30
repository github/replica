import type { RequestHandler } from "express"
import { z } from "zod"

import { readLearningSession } from "../../read-learning-session/index.ts"
import { respondLearningError } from "../../respond-learning-error/index.ts"
import type { LearningsRouteDependencies } from "../../types.ts"

export function get(dependencies: LearningsRouteDependencies): RequestHandler {
  return async (request, response, next) => {
    try {
      const repositoryId = z.uuid().safeParse(request.params.repositoryId)
      if (!repositoryId.success) {
        response
          .status(400)
          .json({ code: "invalid_repository", error: "Enter a valid repository address." })
        return
      }
      const initial = await readLearningSession(request, dependencies)
      if (!initial) {
        response.status(401).json({ code: "sign_in_required", error: "Sign in to continue." })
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
        response.status(403).json({
          code: "repository_administrator_required",
          error: "Repository administrator access is required.",
        })
        return
      }
      const settings = await dependencies.getLearningSettings(repository.id)
      const current = await readLearningSession(request, dependencies)
      if (!current || current.membershipId !== initial.membershipId) {
        response.status(401).json({ code: "sign_in_required", error: "Sign in to continue." })
        return
      }
      if (!(await dependencies.findRepository(current, repository.id))) {
        response.status(404).json({ code: "repository_not_found", error: "Repository not found." })
        return
      }
      if (
        !(await dependencies.authorizeRepositoryAdministration({
          membershipId: current.membershipId,
          repositoryId: repository.id,
        }))
      ) {
        await dependencies.auditRepositoryAdministrationDenial({
          actorMembershipId: current.membershipId,
          operation: "learning_settings",
          repositoryId: repository.id,
        })
        response.status(403).json({
          code: "repository_administrator_required",
          error: "Repository administrator access is required.",
        })
        return
      }
      response.json({ repository, ...settings })
    } catch (error) {
      if (!respondLearningError(response, error)) next(error)
    }
  }
}
