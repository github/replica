import type { Prisma, PrismaClient } from "../../../generated/prisma/client.ts"

/**
 * Saves a `.prototype` result in one conditional update and reports whether anything changed.
 * PostgreSQL rechecks the condition after waiting on a concurrent edit's row lock, so a start page
 * saved in Hub is never replaced, and a Build that is no longer current cannot overwrite a newer
 * result. Repeated passes with the same result leave the row untouched.
 */
export async function recordImportedStartPage(
  database: Pick<PrismaClient, "prototype">,
  buildId: string,
  result: { startPage: string } | { error: string | null },
) {
  const importable: Prisma.PrototypeWhereInput = {
    currentBuildId: buildId,
    startPageSetAt: null,
    branchDeletedAt: null,
    replica: false,
  }
  let where = importable
  let data: Prisma.PrototypeUpdateManyMutationInput
  if ("startPage" in result) {
    data = { startPage: result.startPage, startPageSetAt: new Date(), startPageImportError: null }
  } else {
    data = { startPageImportError: result.error }
    where = {
      ...importable,
      ...(result.error === null
        ? { startPageImportError: { not: null } }
        : {
            OR: [{ startPageImportError: null }, { startPageImportError: { not: result.error } }],
          }),
    }
  }
  const { count } = await database.prototype.updateMany({ where, data })
  return count > 0
}
