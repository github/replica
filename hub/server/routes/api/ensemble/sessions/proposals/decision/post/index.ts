import type { RequestHandler } from "express"
import { z } from "zod"

import { decideEnsembleProposal } from "../../../../../../../domains/ensemble/decide-ensemble-proposal/index.ts"
import { authorizeEnsembleRequest } from "../../../../authorize-ensemble-request/index.ts"
import { respondEnsembleError } from "../../../../respond-ensemble-error/index.ts"
import type { MountedEnsembleDependencies } from "../../../../types.ts"

const paramsSchema = z.object({ sessionId: z.uuid(), artifactId: z.uuid() })
const bodySchema = z
  .object({
    decision: z.enum(["accept", "reject"]),
    contentHash: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    note: z.string().max(2000).optional(),
  })
  .strict()

/** Records a person's accept or reject decision, bound to the content hash they reviewed. */
export function post(dependencies: MountedEnsembleDependencies): RequestHandler {
  return async (request, response, next) => {
    try {
      const authorized = await authorizeEnsembleRequest(request, response, dependencies, "change")
      if (!authorized) return
      const params = paramsSchema.safeParse(request.params)
      const body = bodySchema.safeParse(request.body)
      if (!params.success || !body.success) {
        response.status(400).json({ error: "Send a decision and the content hash you reviewed." })
        return
      }
      const result = await decideEnsembleProposal({
        database: dependencies.database,
        actor: authorized.actor,
        repositoryId: authorized.repositoryId,
        sessionId: params.data.sessionId,
        artifactId: params.data.artifactId,
        decision: body.data.decision === "accept" ? "ACCEPT" : "REJECT",
        contentHash: body.data.contentHash,
        note: body.data.note,
      })
      response.json({ decisionId: result.decisionId, status: result.status.toLowerCase() })
    } catch (error) {
      if (!respondEnsembleError(response, error)) next(error)
    }
  }
}
