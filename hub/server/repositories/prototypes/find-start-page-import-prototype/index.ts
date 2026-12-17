import type { PrismaClient } from "../../../generated/prisma/client.ts"

/**
 * Finds the Prototype a Build may update through the Build's primary key: the Build is the
 * successful current Build and nobody has edited the start page in Hub.
 */
export async function findStartPageImportPrototype(
  database: Pick<PrismaClient, "build">,
  buildId: string,
) {
  const build = await database.build.findUnique({
    where: { id: buildId },
    select: {
      state: true,
      prototype: {
        select: {
          id: true,
          currentBuildId: true,
          startPageSetAt: true,
          branchDeletedAt: true,
          replica: true,
        },
      },
    },
  })
  const prototype = build?.prototype
  if (
    build?.state !== "successful" ||
    !prototype ||
    prototype.currentBuildId !== buildId ||
    prototype.startPageSetAt ||
    prototype.branchDeletedAt ||
    prototype.replica
  ) {
    return null
  }
  return { id: prototype.id }
}
