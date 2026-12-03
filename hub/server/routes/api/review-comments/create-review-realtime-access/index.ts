import { z } from "zod"

import { hashAuthenticationValue } from "../../../../domains/authentication/hash-authentication-value/index.ts"
import {
  authenticateRealtimeTicket,
  type CanvasRealtimeIdentity,
} from "../../../../domains/canvas/authenticate-realtime-ticket/index.ts"
import { realtimeProtocol } from "../../../../domains/canvas/constants.ts"
import { createCanvasAuthorization } from "../../../../domains/canvas/authorization/index.ts"
import { authorizeRealtimeSubscription } from "../../../../domains/canvas/authorize-realtime-subscription/index.ts"
import { readHubSessionCookie } from "../../../../integrations/express/read-hub-session-cookie/index.ts"
import type { RealtimeOptions } from "../../../../integrations/ws/types.ts"
import type { AuthenticationRouteDependencies } from "../../auth/types.ts"
import type { ProductRouteDependencies } from "../../product/types.ts"

const uuid = z.uuid()

export function readReviewChannel(channel: string) {
  const [type, repositoryId, prototypeId, extra] = channel.split(":")
  if (
    type !== "review" ||
    extra !== undefined ||
    !repositoryId ||
    !prototypeId ||
    !uuid.safeParse(repositoryId).success ||
    !uuid.safeParse(prototypeId).success
  )
    return null
  return { repositoryId, prototypeId }
}

/** A Hub session digest for browsers, or a canvas connection admitted by its ticket. */
export type ReviewRealtimeIdentity = string | CanvasRealtimeIdentity

export function createReviewRealtimeAccess(
  authentication: AuthenticationRouteDependencies,
  product: ProductRouteDependencies,
): Pick<
  RealtimeOptions<ReviewRealtimeIdentity>,
  "authenticate" | "authorizeSubscription" | "revalidateSubscriptions"
> {
  async function canvas() {
    const { prisma } = await import("../../../../integrations/prisma/index.ts")
    return {
      prisma,
      authority: createCanvasAuthorization(prisma, product.getRepositoryPermission?.bind(product)),
    }
  }
  return {
    async authenticate(request, signal) {
      // A canvas has no Hub cookie; its subprotocol ticket is the credential, not ambient authority.
      const protocols = request.headers["sec-websocket-protocol"]
      if (protocols?.includes(realtimeProtocol)) {
        const identity = await authenticateRealtimeTicket((await canvas()).prisma, protocols)
        return signal.aborted ? null : identity
      }
      if (request.headers.origin !== authentication.signOut.applicationOrigin) return null
      const cookie = readHubSessionCookie(request, authentication.signOut.secureCookie)
      if (!cookie || signal.aborted) return null
      const digest = hashAuthenticationValue(cookie)
      const current = await authentication.currentSession.restore(digest)
      return current && !signal.aborted ? digest : null
    },
    async authorizeSubscription(identity, channel, signal) {
      if (typeof identity !== "string") {
        const { prisma, authority } = await canvas()
        return authorizeRealtimeSubscription(prisma, authority, identity, channel, signal)
      }
      const digest = identity
      const scope = readReviewChannel(channel)
      if (
        !scope ||
        signal.aborted ||
        !product.authorizeReviewAccess ||
        !product.isPrototypeReviewable
      )
        return false
      const current = await authentication.currentSession.restore(digest)
      if (!current || signal.aborted) return false
      if (
        !(
          await product.authorizeReviewAccess(
            scope.repositoryId,
            { ...current, sessionDigest: digest },
            signal,
          )
        ).canView ||
        signal.aborted
      )
        return false
      if (
        !(await product.isPrototypeReviewable(scope.repositoryId, scope.prototypeId)) ||
        signal.aborted
      )
        return false
      const verified = await authentication.currentSession.restore(digest)
      return Boolean(
        verified &&
        verified.userId === current.userId &&
        verified.membershipId === current.membershipId &&
        verified.externalIdentityId === current.externalIdentityId &&
        verified.sessionProvider === current.sessionProvider &&
        verified.role === current.role &&
        !signal.aborted,
      )
    },
    revalidateSubscriptions: true,
  }
}
