import type { RequestHandler } from "express"
import { z } from "zod"

import { findEnsembleSession } from "../../../../../../repositories/ensemble-sessions/find-ensemble-session/index.ts"
import { authorizeEnsembleRequest } from "../../../authorize-ensemble-request/index.ts"
import { presentEnsembleSession } from "../../../present-ensemble-session/index.ts"
import type { MountedEnsembleDependencies } from "../../../types.ts"

export function get(dependencies: MountedEnsembleDependencies): RequestHandler {
  return async (request, response, next) => {
    try {
      const authorized = await authorizeEnsembleRequest(request, response, dependencies, "view")
      if (!authorized) return
      const sessionId = z.uuid().safeParse(request.params.sessionId)
      if (!sessionId.success) {
        response.status(404).json({ error: "Ensemble session not found." })
        return
      }
      const session = await findEnsembleSession(
        dependencies.database,
        authorized.repositoryId,
        sessionId.data,
      )
      if (!session) {
        response.status(404).json({ error: "Ensemble session not found." })
        return
      }
      response.json(presentEnsembleSession(session))
    } catch (error) {
      next(error)
    }
  }
}
