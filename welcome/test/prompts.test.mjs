import { existsSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"

import { createActions } from "../lib/prompts.mjs"

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")

test("every guide and script a prompt names exists, so prompts stay grounded", () => {
  for (const { id, prompt } of createActions({ repoRoot, baseBranch: "main" })) {
    const named = [
      ...prompt.matchAll(
        /`((?:docs|hub|infrastructure|processes|scripts|starters)\/[\w./-]+\.\w+)`/g,
      ),
    ]
    assert.ok(named.length > 1, `${id} names repository files`)
    for (const [, file] of named) {
      assert.ok(existsSync(path.join(repoRoot, file)), `${id} names ${file}, which doesn't exist`)
    }
  }
})

test("prompts start from the branch Welcome started on, or use the checkout as is without one", () => {
  for (const { id, prompt } of createActions({ repoRoot: "/repo", baseBranch: "build/hub/new" })) {
    assert.match(prompt, /`build\/hub\/new`/, id)
    assert.match(prompt, /Never stash, reset, discard, or commit my existing changes/, id)
  }
  for (const { id, prompt } of createActions({ repoRoot: "/repo", baseBranch: null })) {
    assert.match(prompt, /isn't on a named branch, so use it as it is/, id)
    assert.doesNotMatch(prompt, /git worktree add/, id)
  }
})

test("the create prompt guards against running in the wrong folder or session", () => {
  const { prompt } = createActions({ repoRoot: "/repo", baseBranch: "main" }).find(
    ({ id }) => id === "create-prototype",
  )
  assert.match(
    prompt,
    /If this session is open in a different folder or project, don't change anything there/,
  )
  assert.match(prompt, /check that the new session shows the folder's name before I paste anything/)
  assert.match(prompt, /not carry over any approval to install, commit, push, or publish/)
})

test("from an npx download, prompts clone Replica first and report progress to the running copy", () => {
  const download = { ref: "build/hub/new", cloneTo: "/home/me/replica" }
  for (const { id, prompt } of createActions({ repoRoot: "/cache/replica", download })) {
    assert.match(
      prompt,
      /git clone https:\/\/github\.com\/github\/replica\.git "\/home\/me\/replica"`.*check out `build\/hub\/new`/,
      id,
    )
    assert.match(prompt, /My Replica checkout is at: \/home\/me\/replica/, id)
    assert.match(prompt, /node "\/cache\/replica\/welcome\/mark-done\.mjs"/, id)
    assert.doesNotMatch(prompt, /\/cache\/replica(?!\/welcome\/mark-done)/, id)
  }
})
