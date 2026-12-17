import type { Prisma } from "../../../generated/prisma/client.ts"
import { activeCanvasAccess, activeCanvasGrant, canvasGrantRelations } from "../records/index.ts"

/** Finds a connection by ID while it, or with `access` its current access token, is active. */
export function findActiveCanvasGrant(
  database: Prisma.TransactionClient,
  id: number,
  access: boolean,
) {
  const now = new Date()
  return database.canvasGrant.findFirst({
    where: { id, ...(access ? activeCanvasAccess(now) : activeCanvasGrant(now)) },
    include: canvasGrantRelations,
  })
}
