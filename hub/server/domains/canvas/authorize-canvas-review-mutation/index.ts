import type { Prisma } from "../../../generated/prisma/client.ts"
import { readCanvasAuthority } from "../../../repositories/canvas/authority/index.ts"
import { findCanvasGrant, verifyCanvasAccess } from "../../../repositories/canvas/grants/index.ts"
import { lockCanvasGrant } from "../../../repositories/canvas/records/index.ts"
import type { CanvasAuthorization } from "../authorization/index.ts"

type CanvasViewer = NonNullable<Awaited<ReturnType<CanvasAuthorization["current"]>>>

/**
 * Rechecks a canvas connection inside a review mutation's transaction, as the session check does
 * for Hub pages, so a revoked connection, changed identity or withdrawn repository access cannot
 * save a review change.
 */
export async function authorizeCanvasReviewMutation(
  authority: Pick<CanvasAuthorization, "current">,
  transaction: Prisma.TransactionClient,
  tokenDigest: string,
  userId: string,
  repositoryId: string,
  isRepositoryVisible: (viewer: CanvasViewer) => Promise<boolean>,
) {
  const grant = await findCanvasGrant(transaction, tokenDigest)
  if (!grant || grant.repositoryId !== repositoryId || grant.repository.removedAt) return false
  const reference = await readCanvasAuthority(transaction, grant)
  const viewer = reference && (await authority.current(transaction, reference, undefined, true))
  if (!viewer || viewer.userId !== userId) return false
  await lockCanvasGrant(transaction, grant.id, false)
  return (
    (await verifyCanvasAccess(transaction, grant.id, tokenDigest, new Date())) &&
    isRepositoryVisible(viewer)
  )
}
