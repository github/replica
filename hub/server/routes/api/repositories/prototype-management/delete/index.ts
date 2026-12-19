import type { RequestHandler } from "express"
import { z } from "zod"

import { hashAuthenticationValue } from "../../../../../domains/authentication/hash-authentication-value/index.ts"
import { PrototypeDeletionError } from "../../../../../domains/prototypes/errors.ts"
import { readHubSessionCookie } from "../../../../../integrations/express/read-hub-session-cookie/index.ts"
import { GitHubProviderRequestError } from "../../../../../integrations/github/errors.ts"
import type { CurrentSessionDependencies } from "../../../auth/types.ts"
import type { PublicSharingRouteDependencies } from "../../../public-sharing/types.ts"
import { readProductSession } from "../../../product/read-product-session/index.ts"
import type { ProductRouteDependencies } from "../../../product/types.ts"

const errorStatus = {
  not_signed_in: 401,
  not_found: 404,
  app_permission: 403,
  rejected: 409,
  conflict: 409,
  unavailable: 503,
} as const

export function delete_(
  session: CurrentSessionDependencies,
  deletePrototype: NonNullable<ProductRouteDependencies["deletePrototype"]>,
  publishRevocations?: PublicSharingRouteDependencies["publishRevocations"],
): RequestHandler {
  return async (request, response, next) => {
    try {
      const cookie = readHubSessionCookie(request)
      if (!cookie || !(await readProductSession(cookie, session))) {
        response.status(401).json({ error: "Sign in to continue." })
        return
      }
      const repositoryId = z.uuid().safeParse(request.params.repositoryId)
      const prototypeId = z.uuid().safeParse(request.params.prototypeId)
      if (!repositoryId.success || !prototypeId.success) {
        response.status(400).json({ error: "Enter a valid prototype address." })
        return
      }
      const deleted = await deletePrototype({
        prototypeId: prototypeId.data,
        repositoryId: repositoryId.data,
        sessionDigest: hashAuthenticationValue(cookie),
      })
      // The branch is already gone, so a revocation that cannot publish yet is reported, not failed.
      const revocation =
        deleted.revokedShareLinkIds.length === 0
          ? "revoked"
          : publishRevocations
            ? await publishRevocations(deleted.revokedShareLinkIds)
            : "revoking"
      response.json({
        notice: `Deleted ${deleted.name ?? deleted.branchName} and its ${deleted.branchName} branch.`,
        ...(revocation === "revoking" ? { revocationPending: true } : {}),
      })
    } catch (error) {
      if (error instanceof GitHubProviderRequestError) {
        response.status(503).json({ error: "GitHub repository access is unavailable." })
        return
      }
      if (error instanceof PrototypeDeletionError) {
        response.status(errorStatus[error.code]).json({ error: error.message })
        return
      }
      next(error)
    }
  }
}
