import type { RequestHandler } from "express"
import { z } from "zod"

import { readDecisionModelMember } from "../../../read-decision-model-member/index.ts"
import { parseDecisionModelRequest } from "../../../parse-decision-model-request/index.ts"
import { respondDecisionModelError } from "../../../respond-decision-model-error/index.ts"
import type { DecisionModelRouteDependencies } from "../../../types.ts"

export function post(dependencies: DecisionModelRouteDependencies): RequestHandler {
  return async (request, response, next) => {
    try {
      const repositoryId = parseDecisionModelRequest(z.uuid(), request.params.repositoryId)
      const jobId = parseDecisionModelRequest(z.uuid(), request.params.jobId)
      const session = await readDecisionModelMember(request, response, dependencies)
      if (!session) return
      response.json(
        await dependencies.cancelTraining({
          sessionDigest: session.sessionDigest,
          repositoryId,
          actorMembershipId: session.membershipId,
          jobId,
        }),
      )
    } catch (error) {
      if (!respondDecisionModelError(response, error)) next(error)
    }
  }
}
