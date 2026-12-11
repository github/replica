import type { RequestHandler } from "express"
import { z } from "zod"

import { approveEnsembleVersion } from "../../../../../../../domains/ensemble/approve-ensemble-version/index.ts"
import { authorizeEnsembleRequest } from "../../../../authorize-ensemble-request/index.ts"
import { respondEnsembleError } from "../../../../respond-ensemble-error/index.ts"
import type { MountedEnsembleDependencies } from "../../../../types.ts"

const paramsSchema = z.object({ sessionId: z.uuid(), artifactId: z.uuid() })
const bodySchema = z
  .object({
    contentHash: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    note: z.string().max(2000).optional(),
  })
  .strict()

/** Approves one merged version, bound to the content hash the person reviewed. */
export function post(dependencies: MountedEnsembleDependencies): RequestHandler {
  return async (request, response, next) => {
    try {
      const authorized = await authorizeEnsembleRequest(request, response, dependencies, "change")
      if (!authorized) return
      const params = paramsSchema.safeParse(request.params)
      const body = bodySchema.safeParse(request.body)
      if (!params.success || !body.success) {
        response.status(400).json({ error: "Send the content hash of the version you reviewed." })
        return
      }
      const result = await approveEnsembleVersion({
        database: dependencies.database,
        actor: authorized.actor,
        repositoryId: authorized.repositoryId,
        sessionId: params.data.sessionId,
        artifactId: params.data.artifactId,
        contentHash: body.data.contentHash,
        note: body.data.note,
      })
      response.json(result)
    } catch (error) {
      if (!respondEnsembleError(response, error)) next(error)
    }
  }
}
