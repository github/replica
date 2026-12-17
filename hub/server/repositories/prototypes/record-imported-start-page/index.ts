import type { Prisma, PrismaClient } from "../../../generated/prisma/client.ts"

/**
 * Saves a `.prototype` result in one conditional update and reports whether anything changed.
 * PostgreSQL rechecks the condition after waiting on a concurrent edit's row lock, so a start page
 * edited in Hub is never replaced, and a Build that is no longer current cannot overwrite a newer
 * result. A missing file keeps the last imported start page. Repeated passes with the same result
 * leave the row untouched.
 */
export async function recordImportedStartPage(
  database: Pick<PrismaClient, "prototype">,
  { prototypeId, buildId }: { prototypeId: string; buildId: string },
  result: { startPage: string } | { error: string | null },
) {
  const importable: Prisma.PrototypeWhereInput = {
    id: prototypeId,
    currentBuildId: buildId,
    startPageSetAt: null,
    branchDeletedAt: null,
    replica: false,
  }
  let changed: Prisma.PrototypeWhereInput
  let data: Prisma.PrototypeUpdateManyMutationInput
  if ("startPage" in result) {
    data = { startPage: result.startPage, startPageImportError: null }
    changed = {
      OR: [
        { startPage: null },
        { startPage: { not: result.startPage } },
        { startPageImportError: { not: null } },
      ],
    }
  } else {
    data = { startPageImportError: result.error }
    changed =
      result.error === null
        ? { startPageImportError: { not: null } }
        : { OR: [{ startPageImportError: null }, { startPageImportError: { not: result.error } }] }
  }
  const { count } = await database.prototype.updateMany({
    where: { AND: [importable, changed] },
    data,
  })
  return count > 0
}
