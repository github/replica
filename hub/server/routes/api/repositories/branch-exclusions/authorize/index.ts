import type { Request } from "express"
import { z } from "zod"

import { BranchExclusionsError } from "../../../../../domains/repository-settings/errors.ts"
import { readHubSessionCookie } from "../../../../../integrations/express/read-hub-session-cookie/index.ts"
import type { CurrentSessionDependencies } from "../../../auth/types.ts"
import { readProductSession } from "../../../product/read-product-session/index.ts"
import type { BranchExclusionsRouteDependencies } from "../types.ts"

export async function authorizeBranchExclusions(
  request: Request,
  session: CurrentSessionDependencies,
  dependencies: BranchExclusionsRouteDependencies,
  initial?: {
    membershipId: string
    externalIdentityId?: string | null
    sessionProvider: string | null
  },
) {
  const parsed = z.uuid().safeParse(request.params.repositoryId)
  if (!parsed.success)
    throw new BranchExclusionsError(404, "repository_not_found", "Repository not found.")
  const viewer = await readProductSession(readHubSessionCookie(request), session)
  if (
    !viewer ||
    (initial &&
      (viewer.membershipId !== initial.membershipId ||
        viewer.externalIdentityId !== initial.externalIdentityId ||
        viewer.sessionProvider !== initial.sessionProvider))
  )
    throw new BranchExclusionsError(401, "sign_in_required", "Sign in to continue.")
  if (!(await dependencies.authorizeAdministration(viewer, parsed.data)))
    throw new BranchExclusionsError(
      403,
      "repository_administration_required",
      "Current GitHub repository administrator access is required.",
    )
  const current = await readProductSession(readHubSessionCookie(request), session)
  if (
    !current ||
    current.membershipId !== viewer.membershipId ||
    current.sessionProvider !== viewer.sessionProvider ||
    current.externalIdentityId !== viewer.externalIdentityId
  )
    throw new BranchExclusionsError(401, "sign_in_required", "Sign in to continue.")
  return { repositoryId: parsed.data, viewer: current }
}
