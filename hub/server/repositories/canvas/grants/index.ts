import type { Prisma } from "../../../generated/prisma/client.ts"
import type { CanvasAuthorityReference } from "../authority/index.ts"
import { activeCanvasAccess, activeCanvasGrant, canvasGrantRelations } from "../records/index.ts"

export function issueCanvasGrant(
  database: Prisma.TransactionClient,
  data: Prisma.CanvasGrantUncheckedCreateInput,
) {
  return database.canvasGrant.create({ data })
}

const maxPendingRefreshTokens = 10
const maxRetiredRefreshTokens = 1_000

function refreshableCanvasGrant(refreshDigest: string, now: Date) {
  return {
    OR: [
      { refreshDigest },
      { refreshTokens: { some: { digest: refreshDigest, retiredAt: null } } },
    ],
    revokedAt: null,
    inactiveAt: { gt: now },
  }
}

export function findCanvasGrant(
  database: Prisma.TransactionClient,
  digest: string,
  refresh = false,
) {
  const now = new Date()
  return database.canvasGrant.findFirst({
    where: refresh
      ? refreshableCanvasGrant(digest, now)
      : { tokenDigest: digest, ...activeCanvasAccess(now) },
    include: canvasGrantRelations,
  })
}

export async function verifyCanvasAccess(
  database: Prisma.TransactionClient,
  id: number,
  tokenDigest: string,
  now: Date,
  inactiveAt?: Date,
) {
  const where = { id, tokenDigest, ...activeCanvasAccess(now) }
  if (!inactiveAt)
    return Boolean(await database.canvasGrant.findFirst({ where, select: { id: true } }))
  const result = await database.canvasGrant.updateMany({
    where,
    data: { lastActiveAt: now, inactiveAt },
  })
  return result.count === 1
}

// Renewal with the current refresh token stages another pending token and keeps earlier pending
// ones, so a client still holds a usable token after a lost response or a late duplicate request.
// Presenting a pending token makes it current and retires the previous current token and every
// other pending token; presenting a retired token later revokes the grant.
export async function rotateCanvasAccess(
  database: Prisma.TransactionClient,
  id: number,
  refreshDigest: string,
  credentials: { tokenDigest: string; nextRefreshDigest: string },
  lifetimes: { access: number; retiredRetention: number },
) {
  const now = new Date()
  const active = await database.canvasGrant.findFirst({
    where: { id, ...refreshableCanvasGrant(refreshDigest, now) },
    select: { inactiveAt: true, refreshDigest: true },
  })
  if (!active?.inactiveAt || !active.refreshDigest) return null
  const promoted = active.refreshDigest !== refreshDigest
  if (promoted) {
    await database.canvasRefreshToken.deleteMany({
      where: {
        grantId: id,
        retiredAt: { lt: new Date(now.getTime() - lifetimes.retiredRetention) },
      },
    })
    // Promotion retires the current token and all pending tokens except the one presented.
    const retiredCount = await database.canvasRefreshToken.count({
      where: { grantId: id, retiredAt: { not: null } },
    })
    const pendingCount = await database.canvasRefreshToken.count({
      where: { grantId: id, retiredAt: null },
    })
    if (retiredCount + pendingCount > maxRetiredRefreshTokens) {
      const oldest = await database.canvasRefreshToken.findFirstOrThrow({
        where: { grantId: id, retiredAt: { not: null } },
        orderBy: { retiredAt: "asc" },
        select: { retiredAt: true },
      })
      if (!oldest.retiredAt) throw new Error("Retired canvas refresh token has no retirement time.")
      return {
        status: "limited" as const,
        retryAfter: Math.max(
          1,
          Math.ceil(
            (oldest.retiredAt.getTime() + lifetimes.retiredRetention - now.getTime()) / 1000,
          ),
        ),
      }
    }
  }
  if (
    !promoted &&
    (await database.canvasRefreshToken.count({ where: { grantId: id, retiredAt: null } })) >=
      maxPendingRefreshTokens
  ) {
    return null
  }
  const expiresAt = new Date(
    Math.min(now.getTime() + lifetimes.access, active.inactiveAt.getTime()),
  )
  const [updated] = await database.canvasGrant.updateManyAndReturn({
    where: { id, refreshDigest: active.refreshDigest },
    data: {
      tokenDigest: credentials.tokenDigest,
      expiresAt,
      ...(promoted ? { refreshDigest } : {}),
    },
    select: { id: true, expiresAt: true, inactiveAt: true },
  })
  if (!updated) return null
  if (promoted) {
    await database.canvasRefreshToken.deleteMany({ where: { grantId: id, digest: refreshDigest } })
    await database.canvasRefreshToken.updateMany({
      where: { grantId: id, retiredAt: null },
      data: { retiredAt: now },
    })
    await database.canvasRefreshToken.create({
      data: { grantId: id, digest: active.refreshDigest, retiredAt: now },
    })
  }
  await database.canvasRefreshToken.create({
    data: { grantId: id, digest: credentials.nextRefreshDigest },
  })
  return { status: "ok" as const, grant: updated }
}

export async function revokeCanvasGrant(
  database: Prisma.TransactionClient,
  credential:
    { digest: string; refresh: boolean } | { id: number; owner: CanvasAuthorityReference },
) {
  const now = new Date()
  const where =
    "owner" in credential
      ? { id: credential.id, ...activeCanvasGrant(now), ...credential.owner }
      : credential.refresh
        ? refreshableCanvasGrant(credential.digest, now)
        : { tokenDigest: credential.digest, ...activeCanvasAccess(now) }
  const [revoked] = await database.canvasGrant.updateManyAndReturn({
    where,
    data: { revokedAt: now },
    select: { id: true, repositoryId: true, membershipId: true },
  })
  if (!revoked) return null
  await database.canvasRefreshToken.deleteMany({ where: { grantId: revoked.id } })
  return revoked
}

export function listCanvasGrants(
  database: Prisma.TransactionClient,
  owner: CanvasAuthorityReference,
) {
  return database.canvasGrant.findMany({
    where: { ...activeCanvasGrant(new Date()), ...owner },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      expiresAt: true,
      inactiveAt: true,
      repository: { select: { nameWithOwner: true } },
    },
  })
}
