import type { Prisma } from "../../../generated/prisma/client.ts"
import { readCanvasAuthority } from "../../../repositories/canvas/authority/index.ts"
import { findCanvasGrant, verifyCanvasAccess } from "../../../repositories/canvas/grants/index.ts"
import { lockCanvasGrant } from "../../../repositories/canvas/records/index.ts"
import type { CanvasAuthorization } from "../authorization/index.ts"

type CanvasViewer = NonNullable<Awaited<ReturnType<CanvasAuthorization["current"]>>>

/**
 * Rechecks a canvas connection inside a review mutation's transaction, as the session check does
 * for Hub pages, so a revoked connection, changed identity or withdrawn repository access cannot
 * save a review change. An expected access revision also rejects a change in GitHub access since
 * the request read its permission.
 */
export async function authorizeCanvasReviewMutation(
  authority: Pick<CanvasAuthorization, "current">,
  transaction: Prisma.TransactionClient,
  tokenDigest: string,
  userId: string,
  repositoryId: string,
  isRepositoryVisible: (viewer: CanvasViewer) => Promise<boolean>,
  expectedAccessRevision?: CanvasViewer["githubAccessRevision"],
) {
  const grant = await findCanvasGrant(transaction, tokenDigest)
  if (!grant || grant.repositoryId !== repositoryId || grant.repository.removedAt) return false
  const reference = await readCanvasAuthority(transaction, grant)
  // Checking against the revision the request's permission was read under rejects stale access.
  const expected =
    reference && expectedAccessRevision !== undefined
      ? { ...reference, githubAccessRevision: expectedAccessRevision }
      : reference
  const viewer = expected && (await authority.current(transaction, expected, undefined, true))
  if (!viewer || viewer.userId !== userId) return false
  await lockCanvasGrant(transaction, grant.id, false)
  return (
    (await verifyCanvasAccess(transaction, grant.id, tokenDigest, new Date())) &&
    isRepositoryVisible(viewer)
  )
}
