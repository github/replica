import type { Prisma } from "../../../generated/prisma/client.ts"
import { readCanvasAuthority } from "../../../repositories/canvas/authority/index.ts"
import { findActiveCanvasGrant } from "../../../repositories/canvas/find-active-canvas-grant/index.ts"
import { findReviewRepository } from "../../../repositories/review-comments/collaboration-queries/index.ts"
import type { CanvasRealtimeIdentity } from "../authenticate-realtime-ticket/index.ts"
import type { CanvasAuthorization } from "../authorization/index.ts"

/**
 * Lets a canvas socket follow only its ticket's prototype, and only while the connection is active
 * and its user can still read the repository. Hub reruns this before each delivery and heartbeat.
 */
export async function authorizeRealtimeSubscription(
  database: Prisma.TransactionClient,
  authority: Pick<CanvasAuthorization, "permission">,
  identity: CanvasRealtimeIdentity,
  channel: string,
  signal: AbortSignal,
) {
  if (channel !== `review:${identity.repositoryId}:${identity.prototypeId}`) return false
  const grant = await findActiveCanvasGrant(database, identity.grantId, false)
  if (!grant || grant.repositoryId !== identity.repositoryId || signal.aborted) return false
  const reference = await readCanvasAuthority(database, grant)
  if (!reference || signal.aborted) return false
  if ((await authority.permission(reference, grant.repository)) === "none" || signal.aborted)
    return false
  return Boolean(await findReviewRepository(database, identity.repositoryId, identity.prototypeId))
}
