import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"

import { readSource } from "../lib/source.mjs"

test("a Git checkout is used as is, and an npx copy clones the branch npx was given", async (t) => {
  const checkout = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
  assert.equal(readSource(checkout).download, null)

  const cache = await mkdtemp(path.join(os.tmpdir(), "welcome-npx-"))
  t.after(() => rm(cache, { recursive: true, force: true }))
  const copy = path.join(cache, "node_modules", "@replica", "commands")
  await mkdir(copy, { recursive: true })
  await writeFile(
    path.join(cache, "package.json"),
    JSON.stringify({ _npx: { packages: ["github:github/replica#feature/setup"] } }),
  )
  assert.deepEqual(readSource(copy, { home: "/home/me" }), {
    baseBranch: null,
    download: { ref: "feature/setup", cloneTo: path.join("/home/me", "replica") },
  })
})
