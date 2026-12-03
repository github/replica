import type { RequestHandler } from "express"
import { z } from "zod"

import { readHubSessionCookie } from "../../../../../integrations/express/read-hub-session-cookie/index.ts"
import type { CurrentSessionDependencies } from "../../../auth/types.ts"
import { readProductSession } from "../../../product/read-product-session/index.ts"
import type { ProductRouteDependencies } from "../../../product/types.ts"
import { authorizeHostedShareLinkRequest } from "../../authorize-hosted-share-link-request/index.ts"
import { respondPublicSharingError } from "../../respond-public-sharing-error/index.ts"
import type { PublicSharingRouteDependencies } from "../../types.ts"

// Null removes the password, which the service allows only while passwords are optional.
const bodySchema = z.object({ password: z.string().max(1024).nullable() }).strict()

/** Replaces, adds or, while passwords are optional, removes an export link's password. */
export function patch(
  session: CurrentSessionDependencies,
  sharing: PublicSharingRouteDependencies,
  product?: ProductRouteDependencies,
): RequestHandler {
  return async (request, response, next) => {
    try {
      response.setHeader("Cache-Control", "private, no-store")
      const cookie = readHubSessionCookie(request)
      const initial = await readProductSession(cookie, session)
      if (!cookie || !initial) {
        response.status(401).json({ error: "Sign in to continue." })
        return
      }
      const repositoryId = z.uuid().safeParse(request.params.repositoryId)
      const prototypeId = z.uuid().safeParse(request.params.prototypeId)
      const publicId = z.uuid().safeParse(request.params.shareId)
      const body = bodySchema.safeParse(request.body)
      if (!repositoryId.success || !prototypeId.success || !publicId.success || !body.success) {
        response.status(422).json({ error: "Enter a valid share-link password." })
        return
      }
      if (!sharing.hosted) {
        response.status(422).json({ error: "This Hub cannot protect links with a password." })
        return
      }
      const hosted = await authorizeHostedShareLinkRequest({
        cookie,
        initial,
        session,
        product,
        hosted: sharing.hosted,
        repositoryId: repositoryId.data,
        prototypeId: prototypeId.data,
      })
      const current = hosted.current
      if (current.membershipId !== initial.membershipId || current.userId !== initial.userId) {
        response.status(401).json({ error: "Sign in to continue." })
        return
      }
      const result = await sharing.changePassword({
        repositoryId: repositoryId.data,
        prototypeId: prototypeId.data,
        publicId: publicId.data,
        password: body.data.password,
        actorMembershipId: current.membershipId,
        approval: hosted.approval,
      })
      const notice = body.data.password === null ? "Password removed." : "Password saved."
      response.json(
        result === "pending"
          ? { notice: `${notice} The public link changes when Hub finishes updating it.` }
          : { notice },
      )
    } catch (error) {
      if (!respondPublicSharingError(response, error, true)) next(error)
    }
  }
}
