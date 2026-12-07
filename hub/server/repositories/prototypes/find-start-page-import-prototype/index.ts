import type { PrismaClient } from "../../../generated/prisma/client.ts"

/** Finds the Prototype a Build may seed: the Build is current and Hub has never saved a start page. */
export function findStartPageImportPrototype(
  database: Pick<PrismaClient, "prototype">,
  buildId: string,
) {
  return database.prototype.findFirst({
    where: { currentBuildId: buildId, startPageSetAt: null, branchDeletedAt: null, replica: false },
    select: { id: true },
  })
}
