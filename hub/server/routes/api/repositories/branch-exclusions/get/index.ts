import type { RequestHandler } from "express"

import type { CurrentSessionDependencies } from "../../../auth/types.ts"
import { authorizeBranchExclusions } from "../authorize/index.ts"
import { respondBranchExclusionsError } from "../respond-error/index.ts"
import type { BranchExclusionsRouteDependencies } from "../types.ts"

export function get(
  session: CurrentSessionDependencies,
  dependencies: BranchExclusionsRouteDependencies,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const { repositoryId, viewer } = await authorizeBranchExclusions(
        request,
        session,
        dependencies,
      )
      const result = await dependencies.read(repositoryId)
      await authorizeBranchExclusions(request, session, dependencies, viewer)
      response.json(result)
    } catch (error) {
      if (!respondBranchExclusionsError(response, error)) next(error)
    }
  }
}
