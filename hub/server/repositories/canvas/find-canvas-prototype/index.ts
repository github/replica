import type { Prisma } from "../../../generated/prisma/client.ts"

/** Maps the prototype ID the canvas extension uses to its Hub record in one repository. */
export function findCanvasPrototype(
  database: Prisma.TransactionClient,
  repositoryId: string,
  canvasId: number,
) {
  return database.prototype.findFirst({
    where: { repositoryId, canvasId, branchDeletedAt: null, replica: false },
    select: { id: true, canvasId: true, name: true, branchName: true, registeredAt: true },
  })
}
