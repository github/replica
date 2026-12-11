import type { RequestHandler } from "express"

import {
  ensembleSeatContracts,
  ensembleSeatOrder,
} from "../../../../../domains/ensemble/constants.ts"
import { listEnsembleSessions } from "../../../../../repositories/ensemble-sessions/list-ensemble-sessions/index.ts"
import { authorizeEnsembleRequest } from "../../authorize-ensemble-request/index.ts"
import type { MountedEnsembleDependencies } from "../../types.ts"

/** Lists recent sessions together with the public seat contracts and the seats' origin. */
export function get(dependencies: MountedEnsembleDependencies): RequestHandler {
  return async (request, response, next) => {
    try {
      const authorized = await authorizeEnsembleRequest(request, response, dependencies, "view")
      if (!authorized) return
      const sessions = await listEnsembleSessions(dependencies.database, authorized.repositoryId)
      response.json({
        seatOrigin: dependencies.seats.origin.toLowerCase(),
        seats: ensembleSeatOrder.map((seat) => ensembleSeatContracts[seat]),
        sessions: sessions.map((session) => ({
          id: session.id,
          title: session.title,
          state: session.state.toLowerCase(),
          createdAt: session.createdAt.toISOString(),
          createdBy: session.createdBy.profile?.login ?? null,
        })),
      })
    } catch (error) {
      next(error)
    }
  }
}
