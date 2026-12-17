import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdir, rm } from "node:fs/promises"
import path from "node:path"
import { describe, it } from "node:test"

import { readCanvasRepository } from "./index.mjs"

describe("readCanvasRepository()", () => {
  it("gives a local checkout one name whatever the case of its folder hint", async () => {
    const workspace = path.join(process.cwd(), "storage/replica-extension-tests", randomUUID())
    const repositoryPath = path.join(workspace, ".local/prototypes/MyProto")
    await mkdir(repositoryPath, { recursive: true })
    try {
      execFileSync("git", ["init", "-q", "-b", "main"], {
        cwd: repositoryPath,
      })
      // The canvas lowercases its hint; the learnings hook passes the folder name unchanged.
      for (const hint of ["local/myproto", "local/MyProto"]) {
        const { repository, local } = await readCanvasRepository({
          repositoryPath,
          target: { repository: hint },
        })
        assert.deepEqual({ repository, local }, { repository: "local/myproto", local: true })
      }
      const other = await readCanvasRepository({
        repositoryPath,
        target: { repository: "local/another" },
      })
      assert.equal(other.local, false)
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })
})
