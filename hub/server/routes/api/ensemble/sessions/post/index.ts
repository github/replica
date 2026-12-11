import type { RequestHandler } from "express"
import { z } from "zod"

import { startEnsembleSession } from "../../../../../domains/ensemble/start-ensemble-session/index.ts"
import { authorizeEnsembleRequest } from "../../authorize-ensemble-request/index.ts"
import { respondEnsembleError } from "../../respond-ensemble-error/index.ts"
import type { MountedEnsembleDependencies } from "../../types.ts"

const bodySchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    brief: z.string().trim().min(1).max(4000),
  })
  .strict()

/** Creates a session from a brief and runs its first round of seat work. */
export function post(dependencies: MountedEnsembleDependencies): RequestHandler {
  return async (request, response, next) => {
    try {
      const authorized = await authorizeEnsembleRequest(request, response, dependencies, "change")
      if (!authorized) return
      const body = bodySchema.safeParse(request.body)
      if (!body.success) {
        response
          .status(400)
          .json({ error: "Enter a title and a brief of at most 4,000 characters." })
        return
      }
      const session = await startEnsembleSession({
        database: dependencies.database,
        seats: dependencies.seats,
        repositoryId: authorized.repositoryId,
        actorId: authorized.actor.userId,
        title: body.data.title,
        brief: body.data.brief,
        guidance: [],
      })
      response.status(201).json(session)
    } catch (error) {
      if (!respondEnsembleError(response, error)) next(error)
    }
  }
}
