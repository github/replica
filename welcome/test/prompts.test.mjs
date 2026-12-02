import { existsSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"

import { createActions } from "../lib/prompts.mjs"

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")

test("every checkout path a prompt names exists, so prompts stay grounded in real guides", () => {
  for (const { id, prompt } of createActions(repoRoot)) {
    const named =
      prompt.match(
        new RegExp(`${repoRoot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^\\s,)]*`, "g"),
      ) ?? []
    assert.ok(named.length > 1, `${id} names checkout paths`)
    for (const file of named.map((match) => match.replace(/[.:]$/, "")))
      assert.ok(existsSync(file), `${id} names ${file}, which doesn't exist`)
  }
})
