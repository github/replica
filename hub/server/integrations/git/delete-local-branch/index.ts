import { execFile } from "node:child_process"
import { promisify } from "node:util"

import { LocalBranchDeletionError } from "./errors.ts"

const execute = promisify(execFile)

function failureReason(error: unknown) {
  const stderr =
    error && typeof error === "object" && "stderr" in error && typeof error.stderr === "string"
      ? error.stderr
      : ""
  return (
    stderr
      .split("\n")
      .map((line) => line.replace(/^(error|fatal): /, "").trim())
      .find(Boolean)
      ?.slice(0, 300) ?? null
  )
}

/** Deletes one local branch head. Git refuses a branch that a worktree has checked out. */
export async function deleteLocalBranch(
  repositoryPath: string,
  branchName: string,
): Promise<"deleted" | "missing"> {
  try {
    await execute("git", [
      "-C",
      repositoryPath,
      "show-ref",
      "--verify",
      "--quiet",
      `refs/heads/${branchName}`,
    ])
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && String(error.code) === "1") {
      return "missing"
    }
    throw new LocalBranchDeletionError(failureReason(error), { cause: error })
  }

  try {
    await execute("git", ["-C", repositoryPath, "branch", "-D", "--", branchName], {
      encoding: "utf8",
    })
    return "deleted"
  } catch (error) {
    throw new LocalBranchDeletionError(failureReason(error), { cause: error })
  }
}
