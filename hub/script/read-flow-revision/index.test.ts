import { execFile } from "node:child_process"
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"

import { describe, expect, it, onTestFinished } from "vitest"

import { readFlowRevision } from "./index"

describe("readFlowRevision()", () => {
  it.each(["hub", "packages"])("fingerprints untracked %s files from hub/", async (directory) => {
    const root = await mkdtemp(join(tmpdir(), "replica-flow-revision-"))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    const git = promisify(execFile)
    await git("git", ["init", "-q", root])
    await git("git", [
      "-C",
      root,
      "-c",
      "user.name=Flow fixture",
      "-c",
      "user.email=fixture@example.test",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--allow-empty",
      "-qm",
      "Fixture",
    ])
    const project = join(root, "hub")
    await mkdir(project)
    if (directory !== "hub") await mkdir(join(root, directory))
    const file = join(root, directory, "new.ts")
    const clean = await readFlowRevision(project)
    expect(clean.dirty).toBe(false)
    await writeFile(file, "export const value = 1\n")
    const first = await readFlowRevision(project)
    await writeFile(file, "export const value = 2\n")
    const second = await readFlowRevision(project)
    expect(first.commit).toBe(clean.commit)
    expect(first.dirty).toBe(true)
    expect(second.fingerprint).not.toBe(first.fingerprint)
  })
})
