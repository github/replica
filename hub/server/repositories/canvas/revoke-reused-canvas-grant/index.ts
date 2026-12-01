import type { Prisma } from "../../../generated/prisma/client.ts"
import { activeCanvasGrant } from "../records/index.ts"

export async function revokeReusedCanvasGrant(
  database: Prisma.TransactionClient,
  retiredRefreshDigest: string,
) {
  const now = new Date()
  const [revoked] = await database.canvasGrant.updateManyAndReturn({
    where: {
      retiredRefreshTokens: { some: { digest: retiredRefreshDigest } },
      ...activeCanvasGrant(now),
    },
    data: { revokedAt: now },
    select: { id: true, repositoryId: true, membershipId: true },
  })
  return revoked ?? null
}
