import { execFile } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import { describe, expect, it, onTestFinished } from "vitest"

import { LocalBranchDeletionError } from "./errors"

import { deleteLocalBranch } from "."

const execute = promisify(execFile)

async function git(directory: string, ...arguments_: string[]) {
  const { stdout } = await execute("git", ["-C", directory, ...arguments_])
  return stdout.trim()
}

async function createRepository() {
  const directory = await mkdtemp(path.join(tmpdir(), "replica-delete-branch-"))
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  await git(directory, "init", "--quiet", "--initial-branch=main")
  await git(
    directory,
    "-c",
    "user.name=Local",
    "-c",
    "user.email=local@example.com",
    "commit",
    "--quiet",
    "--allow-empty",
    "--message=Initial",
  )
  await git(directory, "branch", "prototype/outdated")
  await git(directory, "branch", "prototype/outdated-follow-up", "prototype/outdated")
  return directory
}

describe("deleteLocalBranch()", () => {
  it("deletes only the named branch and treats a missing branch as already deleted", async () => {
    const directory = await createRepository()

    await expect(deleteLocalBranch(directory, "prototype/outdated")).resolves.toBe("deleted")
    await expect(deleteLocalBranch(directory, "prototype/outdated")).resolves.toBe("missing")
    expect(await git(directory, "branch", "--format=%(refname:short)")).toBe(
      "main\nprototype/outdated-follow-up",
    )
  })

  it("reports Git's reason when the branch is checked out", async () => {
    const directory = await createRepository()
    await git(directory, "switch", "--quiet", "prototype/outdated")

    const failure = await deleteLocalBranch(directory, "prototype/outdated").catch(
      (error: unknown) => error,
    )
    expect(failure).toBeInstanceOf(LocalBranchDeletionError)
    expect((failure as LocalBranchDeletionError).reason).toMatch(
      /cannot delete branch 'prototype\/outdated'/i,
    )
  })

  it("reports when the local path is not a Git repository", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "replica-delete-branch-"))
    onTestFinished(() => rm(directory, { recursive: true, force: true }))

    const failure = await deleteLocalBranch(directory, "prototype/outdated").catch(
      (error: unknown) => error,
    )
    expect(failure).toBeInstanceOf(LocalBranchDeletionError)
    expect((failure as LocalBranchDeletionError).reason).toMatch(/not a git repository/i)
  })
})
