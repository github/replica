import type { Response } from "express"

import type { PrismaClient } from "../../../../generated/prisma/client.ts"
import { verifyCanvasAccess } from "../../../../repositories/canvas/grants/index.ts"
import type { ProductRouteDependencies } from "../../product/types.ts"

/**
 * Rechecks the connection and the stored repository access after a protected read, as Hub's
 * review pages do, so access withdrawn during the read returns nothing. Answers 401 itself.
 */
export async function confirmCanvasRead(
  response: Response,
  database: PrismaClient,
  isRepositoryVisible: ProductRouteDependencies["isRepositoryVisible"],
  scope: {
    grantId: number
    tokenDigest: string
    viewer: Parameters<ProductRouteDependencies["isRepositoryVisible"]>[0]
    repository: { id: string }
  },
) {
  if (
    (await verifyCanvasAccess(database, scope.grantId, scope.tokenDigest, new Date())) &&
    (await isRepositoryVisible(scope.viewer, scope.repository.id))
  )
    return true
  response.status(401).json({ error: "Canvas connection is no longer active." })
  return false
}
