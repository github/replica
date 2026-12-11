import type { RequestHandler } from "express"
import { z } from "zod"

import { mergeEnsembleVersion } from "../../../../../../domains/ensemble/merge-ensemble-version/index.ts"
import { authorizeEnsembleRequest } from "../../../authorize-ensemble-request/index.ts"
import { respondEnsembleError } from "../../../respond-ensemble-error/index.ts"
import type { MountedEnsembleDependencies } from "../../../types.ts"

/** Merges the accepted proposals into a new candidate version. */
export function post(dependencies: MountedEnsembleDependencies): RequestHandler {
  return async (request, response, next) => {
    try {
      const authorized = await authorizeEnsembleRequest(request, response, dependencies, "change")
      if (!authorized) return
      const sessionId = z.uuid().safeParse(request.params.sessionId)
      if (!sessionId.success) {
        response.status(404).json({ error: "Ensemble session not found." })
        return
      }
      const version = await mergeEnsembleVersion({
        database: dependencies.database,
        actor: authorized.actor,
        repositoryId: authorized.repositoryId,
        sessionId: sessionId.data,
      })
      response.status(201).json(version)
    } catch (error) {
      if (!respondEnsembleError(response, error)) next(error)
    }
  }
}
