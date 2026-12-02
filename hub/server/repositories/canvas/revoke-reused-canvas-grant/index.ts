import type { Prisma } from "../../../generated/prisma/client.ts"
import { activeCanvasGrant } from "../records/index.ts"

export async function revokeReusedCanvasGrant(
  database: Prisma.TransactionClient,
  retiredRefreshDigest: string,
) {
  const now = new Date()
  const [revoked] = await database.canvasGrant.updateManyAndReturn({
    where: {
      refreshTokens: { some: { digest: retiredRefreshDigest, retiredAt: { not: null } } },
      ...activeCanvasGrant(now),
    },
    data: { revokedAt: now },
    select: { id: true, repositoryId: true, membershipId: true },
  })
  if (!revoked) return null
  await database.canvasRefreshToken.deleteMany({ where: { grantId: revoked.id } })
  return revoked
}
