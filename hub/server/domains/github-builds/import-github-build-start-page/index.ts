import type { PrismaClient } from "../../../generated/prisma/client.ts"
import type { createGitHubActionsClient } from "../../../integrations/github/create-github-actions-client/index.ts"
import type { GitHubPrototypeFile } from "../../../integrations/github/create-github-actions-client/types.ts"
import { findStartPageImportPrototype } from "../../../repositories/prototypes/find-start-page-import-prototype/index.ts"
import { recordImportedStartPage } from "../../../repositories/prototypes/record-imported-start-page/index.ts"
import { readPrototypeStartPage } from "../../../utils/read-prototype-start-page/index.ts"

const correction = "Fix the file and push a new commit, or set the start page here."

export const startPageImportErrors = {
  notFile: `Could not import .prototype: use a regular file, not a symbolic link or directory. ${correction}`,
  tooLarge: `Could not import .prototype: keep the file within 4 KiB. ${correction}`,
  invalid: `Could not import .prototype: use a JSON object with a local startPage route, such as {"startPage": "/settings"}. ${correction}`,
}

function readResult(file: GitHubPrototypeFile): { startPage: string } | { error: string | null } {
  if (file.status === "absent") return { error: null }
  if (file.status === "not-file") return { error: startPageImportErrors.notFile }
  if (file.status === "too-large") return { error: startPageImportErrors.tooLarge }
  const startPage = readPrototypeStartPage(file.content)
  return startPage ? { startPage } : { error: startPageImportErrors.invalid }
}

/**
 * Seeds a Prototype's start page from `.prototype` at its current Build's exact commit until Hub
 * saves one. A missing file clears an earlier import error; an invalid file records one. Returns
 * "skipped" when nothing changed.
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
): Promise<"skipped" | "imported" | "absent" | "invalid"> {
  if (!(await findStartPageImportPrototype(database, build.buildId))) return "skipped"
  const result = readResult(await client.readPrototypeFile(build.commitSha))
  if (!(await recordImportedStartPage(database, build.buildId, result))) return "skipped"
  if ("startPage" in result) return "imported"
  return result.error ? "invalid" : "absent"
}
