// Changes: the diff helpers the canvas draws with, and the worker's read of a real branch or pull request through the
// GitHub App, against a fake GitHub. Nothing leaves the machine.
//   node --test tests/changes.test.mjs
import { test } from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { readChanges } from "../src/github-app.ts"

createRequire(import.meta.url)("../public/changes.js")
const kit = globalThis.changeKit

// ---------- diff helpers ----------

test("diffRows numbers lines and counts the unchanged lines between hunks", () => {
  const rows = kit.diffRows(
    "@@ -3,4 +3,5 @@ fn\n a\n-b\n+c\n+d\n e\n@@ -40,2 +41,2 @@\n x\n-y\n+z\n\\ No newline at end of file\n",
  )
  assert.deepEqual(
    rows.map((r) => [r.kind, r.gap ?? null, r.o ?? null, r.n ?? null]),
    [
      ["hunk", 2, null, null],
      ["ctx", null, 3, 3],
      ["del", null, 4, null],
      ["add", null, null, 4],
      ["add", null, null, 5],
      ["ctx", null, 5, 6],
      ["hunk", 34, null, null], // lines 6 to 39 are unchanged
      ["ctx", null, 40, 41],
      ["del", null, 41, null],
      ["add", null, null, 42],
    ],
  )
})

test("diffRows reads a new file without a fold", () => {
  const rows = kit.diffRows("@@ -0,0 +1,2 @@\n+one\n+two")
  assert.equal(rows[0].gap, 0)
  assert.deepEqual(
    rows.slice(1).map((r) => [r.kind, r.n, r.text]),
    [
      ["add", 1, "one"],
      ["add", 2, "two"],
    ],
  )
})

test("fromGitHub keeps GitHub's patch, and says why when there is none", () => {
  const file = { path: "a.ts", status: "modified", additions: 1, deletions: 0 }
  assert.equal(kit.fromGitHub({ ...file, patch: "@@ -1 +1,2 @@\n a\n+b" }).note, null)
  assert.match(kit.fromGitHub({ ...file, patch: null }).note, /too large/)
  assert.equal(kit.fromGitHub({ ...file, status: "removed", patch: null }).note, "File deleted.")
  assert.match(kit.fromGitHub({ ...file, status: "renamed", patch: null }).note, /Renamed/)
  assert.deepEqual(
    [kit.fromGitHub({ ...file, patch: null }).add, kit.fromGitHub({ ...file, patch: null }).del],
    [1, 0],
  )
})

test("realRevisions keeps each commit's place when earlier commits were left out", () => {
  const f = { path: "a", status: "modified", additions: 2, deletions: 1, patch: "" }
  const revs = kit.realRevisions({
    more: 3,
    revisions: [
      { sha: "a".repeat(40), title: "First", author: "octo", files: [f, f] },
      { sha: "b".repeat(40), title: "Second", author: "octo", files: [] },
    ],
  })
  assert.deepEqual(
    revs.map((r) => [r.n, r.id, r.title, r.stat.add, r.stat.del]),
    [
      [4, "a".repeat(40), "First", 4, 2],
      [5, "b".repeat(40), "Second", 0, 0],
    ],
  )
})

test("githubLink opens github.com links only", () => {
  assert.equal(kit.githubLink("https://github.com/o/r/pull/1"), "https://github.com/o/r/pull/1")
  assert.equal(kit.githubLink("https://evil.example/o/r"), null)
  assert.equal(kit.githubLink("javascript:alert(1)"), null)
})

// ---------- readChanges against a fake GitHub ----------

const keys = await crypto.subtle.generateKey(
  {
    name: "RSASSA-PKCS1-v1_5",
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: "SHA-256",
  },
  true,
  ["sign", "verify"],
)
const pkcs8 = Buffer.from(await crypto.subtle.exportKey("pkcs8", keys.privateKey)).toString(
  "base64",
)
const cfg = {
  appId: "1",
  slug: "replica-test",
  privateKey: `-----BEGIN PRIVATE KEY-----\n${pkcs8}\n-----END PRIVATE KEY-----`,
}
const A = "a".repeat(40)
const BRANCH = `copilot/${"c".repeat(32)}`

// Routes are [method, path, status, body]; every call is recorded so a test can see exactly what was asked.
function fakeGitHub(routes) {
  const calls = []
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input))
    const method = init.method ?? "GET"
    const body = init.body ? JSON.parse(init.body) : undefined
    calls.push({ method, path: url.pathname + url.search, body })
    const hit = routes.find(([m, p]) => m === method && p === url.pathname + url.search)
    const [, , status, data] = hit ?? [method, "", 404, { message: "Not Found" }]
    return new Response(JSON.stringify(data), { status })
  }
  return calls
}
const installed = [
  ["GET", "/repos/o/r/installation", 200, { id: 7 }],
  ["POST", "/app/installations/7/access_tokens", 201, { token: "t" }],
]
const commitA = [
  "GET",
  `/repos/o/r/commits/${A}`,
  200,
  {
    author: { login: "replica-copilot[bot]" },
    commit: { message: "Add prototype: Follow-ups\n\nMore detail", author: { name: "Replica" } },
    files: [
      {
        filename: "prototypes/x/README.md",
        status: "added",
        additions: 2,
        deletions: 0,
        patch: "@@ -0,0 +1,2 @@\n+# Follow-ups\n+",
      },
    ],
  },
]

test("a pull request's commits become revisions, read with a read-only token", async () => {
  const calls = fakeGitHub([
    ...installed,
    [
      "GET",
      "/repos/o/r/pulls/12",
      200,
      { html_url: "https://github.com/o/r/pull/12", base: { ref: "main" }, head: { ref: BRANCH } },
    ],
    ["GET", "/repos/o/r/pulls/12/commits?per_page=100", 200, [{ sha: A }, { sha: "not-a-sha" }]],
    [
      "GET",
      "/repos/o/r/pulls/12/files?per_page=100",
      200,
      [
        {
          filename: "prototypes/x/README.md",
          status: "added",
          additions: 2,
          deletions: 0,
          patch: "@@ -0,0 +1,2 @@\n+# Follow-ups\n+",
        },
        { filename: "prototypes/x/logo.png", status: "added", additions: 0, deletions: 0 },
      ],
    ],
    commitA,
  ])
  const out = await readChanges(cfg, "o/r", { pull: 12 })
  assert.equal(out.ok, true)
  assert.equal(out.source, "pull")
  assert.equal(out.url, "https://github.com/o/r/pull/12")
  assert.deepEqual([out.base, out.head, out.more], ["main", BRANCH, 0])
  assert.deepEqual(
    out.files.map((f) => [f.path, f.patch === null]),
    [
      ["prototypes/x/README.md", false],
      ["prototypes/x/logo.png", true],
    ],
  )
  assert.equal(out.revisions.length, 1, "a malformed sha is never fetched")
  assert.deepEqual(
    [out.revisions[0].title, out.revisions[0].author],
    ["Add prototype: Follow-ups", "replica-copilot[bot]"],
  )
  const mint = calls.find((c) => c.method === "POST")
  assert.deepEqual(mint.body, {
    repositories: ["r"],
    permissions: { contents: "read", pull_requests: "read" },
  })
  assert.deepEqual(
    calls.filter((c) => c.method !== "GET").map((c) => c.path),
    ["/app/installations/7/access_tokens"],
    "nothing but the token request writes",
  )
})

test("a branch is compared with the default branch, its name escaped", async () => {
  const calls = fakeGitHub([
    ...installed,
    ["GET", "/repos/o/r", 200, { default_branch: "main" }],
    [
      "GET",
      `/repos/o/r/compare/main...copilot%2F${"c".repeat(32)}`,
      200,
      {
        html_url: `https://github.com/o/r/compare/main...${BRANCH}`,
        commits: [{ sha: A }],
        files: [],
      },
    ],
    commitA,
  ])
  const out = await readChanges(cfg, "o/r", { branch: BRANCH })
  assert.equal(out.ok, true)
  assert.deepEqual([out.source, out.base, out.head], ["branch", "main", BRANCH])
  assert.ok(calls.some((c) => c.path === `/repos/o/r/compare/main...copilot%2F${"c".repeat(32)}`))
})

test("no branch yet answers no-branch, so the canvas keeps its sample", async () => {
  fakeGitHub([...installed, ["GET", "/repos/o/r", 200, { default_branch: "main" }]])
  assert.deepEqual(await readChanges(cfg, "o/r", { branch: BRANCH }), {
    ok: false,
    error: "no-branch",
  })
})

test("only Copilot's proposal branches and real pull request numbers are read", async () => {
  const calls = fakeGitHub(installed)
  for (const target of [
    { branch: "main" },
    { branch: "copilot/../../x" },
    { pull: 0 },
    { pull: 1.5 },
  ]) {
    const out = await readChanges(cfg, "o/r", target)
    assert.equal(out.ok, false)
    assert.equal(out.error, "github")
  }
  assert.equal(calls.length, 0, "refused before any GitHub call")
})

test("an app that isn't installed says so", async () => {
  fakeGitHub([])
  assert.deepEqual(await readChanges(cfg, "o/r", { pull: 3 }), {
    ok: false,
    error: "not-installed",
  })
})

test("a link that isn't on github.com is refused", async () => {
  fakeGitHub([
    ...installed,
    [
      "GET",
      "/repos/o/r/pulls/3",
      200,
      { html_url: "https://evil.example/pull/3", base: { ref: "main" }, head: { ref: BRANCH } },
    ],
  ])
  const out = await readChanges(cfg, "o/r", { pull: 3 })
  assert.equal(out.ok, false)
  assert.equal(out.error, "github")
})
