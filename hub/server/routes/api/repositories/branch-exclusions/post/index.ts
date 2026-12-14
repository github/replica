import type { RequestHandler } from "express"

import { BranchExclusionsError } from "../../../../../domains/repository-settings/errors.ts"
import { branchExclusionsInputSchema } from "../../../../../domains/repository-settings/schemas.ts"
import type { CurrentSessionDependencies } from "../../../auth/types.ts"
import { authorizeBranchExclusions } from "../authorize/index.ts"
import { respondBranchExclusionsError } from "../respond-error/index.ts"
import type { BranchExclusionsRouteDependencies } from "../types.ts"

export function post(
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
      const parsed = branchExclusionsInputSchema.safeParse(request.body)
      if (!parsed.success)
        throw new BranchExclusionsError(
          422,
          "invalid_prefixes",
          "Enter up to 50 distinct prefixes of 1–100 characters without spaces or control characters, and reload the current settings.",
        )
      const result = await dependencies.propose(
        repositoryId,
        parsed.data,
        async () => {
          await authorizeBranchExclusions(request, session, dependencies, viewer)
        },
        viewer.membershipId,
      )
      response.status(result.state === "created" ? 201 : 200).json(result)
    } catch (error) {
      if (!respondBranchExclusionsError(response, error)) next(error)
    }
  }
}
