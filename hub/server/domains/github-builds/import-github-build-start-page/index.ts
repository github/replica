import type { PrismaClient } from "../../../generated/prisma/client.ts"
import type { createGitHubActionsClient } from "../../../integrations/github/create-github-actions-client/index.ts"
import type { GitHubPrototypeFile } from "../../../integrations/github/create-github-actions-client/types.ts"
import { findStartPageImportPrototype } from "../../../repositories/prototypes/find-start-page-import-prototype/index.ts"
import { recordImportedStartPage } from "../../../repositories/prototypes/record-imported-start-page/index.ts"
import { readPrototypeStartPage } from "../../../utils/read-prototype-start-page/index.ts"
import { startPageImportErrors } from "./constants.ts"

function readResult(
  file: Exclude<GitHubPrototypeFile, { status: "unlistable" }>,
): { startPage: string } | { error: string | null } {
  if (file.status === "absent") return { error: null }
  if (file.status === "not-file") return { error: startPageImportErrors.notFile }
  if (file.status === "too-large") return { error: startPageImportErrors.tooLarge }
  const startPage = readPrototypeStartPage(file.content)
  return startPage ? { startPage } : { error: startPageImportErrors.invalid }
}

/**
 * Follows `.prototype` at a Prototype's successful current Build's exact commit until someone edits
 * the start page in Hub. A missing file keeps the last imported start page and clears an earlier
 * import error; an invalid file records one. Returns "skipped" when nothing changed. Provider and
 * database errors throw so the caller can retry.
 */
export async function importGitHubBuildStartPage(
  {
    database,
    client,
  }: {
    database: PrismaClient
    client: Pick<ReturnType<typeof createGitHubActionsClient>, "readPrototypeFile">
  },
  build: { buildId: string; commitSha: string },
): Promise<"skipped" | "unlistable" | "imported" | "absent" | "invalid"> {
  const prototype = await findStartPageImportPrototype(database, build.buildId)
  if (!prototype) return "skipped"
  const file = await client.readPrototypeFile(build.commitSha)
  if (file.status === "unlistable") return "unlistable"
  const result = readResult(file)
  const recorded = await recordImportedStartPage(
    database,
    { prototypeId: prototype.id, buildId: build.buildId },
    result,
  )
  if (!recorded) return "skipped"
  if ("startPage" in result) return "imported"
  return result.error ? "invalid" : "absent"
}
