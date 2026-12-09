import { resolve } from "node:path"

import { CommandExecutionError } from "../../../installer/command/index.ts"
import type { RunCommand } from "../../../installer/types.ts"

// Whether this checkout already contains the last deployed commit, so an Update is not silently a rollback.
export async function sourceAncestry(
  run: RunCommand,
  deployedCommit: string,
): Promise<"contains" | "older" | "unknown"> {
  const repository = resolve(import.meta.dirname, "../../../..")
  const git = (...args: string[]) => run("git", args, { cwd: repository, recoverable: true })
  try {
    await git("cat-file", "-e", `${deployedCommit}^{commit}`)
  } catch (error) {
    if (error instanceof CommandExecutionError && !error.aborted) return "unknown"
    throw error
  }
  try {
    await git("merge-base", "--is-ancestor", deployedCommit, "HEAD")
    return "contains"
  } catch (error) {
    if (error instanceof CommandExecutionError && !error.aborted && error.exitCode === 1)
      return "older"
    if (error instanceof CommandExecutionError && !error.aborted) return "unknown"
    throw error
  }
}
