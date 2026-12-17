import { execFile } from "node:child_process"
import { promisify } from "node:util"

import { LocalBranchDeletionError } from "./errors.ts"

const execute = promisify(execFile)

/** Deletes one local branch head. Git refuses a branch that a worktree has checked out. */
export async function deleteLocalBranch(
  repositoryPath: string,
  branchName: string,
): Promise<"deleted" | "missing"> {
  const exists = await execute("git", [
    "-C",
    repositoryPath,
    "show-ref",
    "--verify",
    "--quiet",
    `refs/heads/${branchName}`,
  ]).then(
    () => true,
    () => false,
  )
  if (!exists) return "missing"
  try {
    await execute("git", ["-C", repositoryPath, "branch", "-D", "--", branchName], {
      encoding: "utf8",
    })
    return "deleted"
  } catch (error) {
    const stderr =
      error && typeof error === "object" && "stderr" in error && typeof error.stderr === "string"
        ? error.stderr
        : ""
    const reason = stderr
      .split("\n")
      .map((line) => line.replace(/^(error|fatal): /, "").trim())
      .find(Boolean)
    throw new LocalBranchDeletionError(reason?.slice(0, 300) ?? null, { cause: error })
  }
}
