import { execFileSync, spawnSync } from "node:child_process"
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { pathToFileURL } from "node:url"
import { afterEach, describe, expect, it, vi } from "vitest"

import { renderArtifact } from "../render-artifact/index.ts"
import type { ReviewSettings } from "../review-config/index.ts"
import type { ReviewOutput } from "../review-output/index.ts"
import { makeSnapshot } from "../review-snapshot/index.ts"
import { emptyUsage, type ReviewRequest, type ReviewRun } from "../run-review/index.ts"
import { reviewerVersion, reviewPullRequest, type PullRequestReviewOptions } from "./index.ts"

// Makes real snapshots unless a test makes one fail.
vi.mock(import("../review-snapshot/index.ts"), async (importOriginal) => {
  const snapshots = await importOriginal()
  return { ...snapshots, makeSnapshot: vi.fn(snapshots.makeSnapshot) }
})

type Files = Record<string, string | Buffer | null>

const folders: string[] = []

afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })))
})

async function tempFolder() {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "review-pull-request-")))
  folders.push(folder)
  return folder
}

function git(cwd: string, ...args: string[]) {
  return execFileSync(
    "git",
    [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    {
      cwd,
      encoding: "utf8",
      env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
    },
  ).trim()
}

// Writes each file, or deletes it when its content is null.
async function writeFiles(folder: string, files: Files) {
  for (const [path, content] of Object.entries(files)) {
    if (content === null) {
      await rm(join(folder, path))
    } else {
      await mkdir(dirname(join(folder, path)), { recursive: true })
      await writeFile(join(folder, path), content)
    }
  }
}

async function newRepository() {
  const repository = await tempFolder()
  git(repository, "init", "-q", "-b", "main")
  return repository
}

async function commit(repository: string, files: Files) {
  await writeFiles(repository, files)
  git(repository, "add", "-A")
  git(repository, "commit", "-qm", "change")
  return git(repository, "rev-parse", "HEAD")
}

describe("reviewerVersion", () => {
  it("names the last commit that changed what reviews find", async () => {
    const repository = await newRepository()
    const directory = join(repository, "packages/review")

    await commit(repository, { "packages/review/README.md": "# Review\n", "hub/x.ts": "x\n" })
    expect(await reviewerVersion(directory)).toBe("uncommitted")

    const code = await commit(repository, { "packages/review/src/run-review/index.ts": "a\n" })
    expect(await reviewerVersion(directory)).toBe(code)
    const method = await commit(repository, { "packages/review/reviewers/replica/SKILL.md": "a\n" })
    expect(await reviewerVersion(directory)).toBe(method)
    const lock = await commit(repository, { "packages/review/package-lock.json": "{}\n" })
    expect(await reviewerVersion(directory)).toBe(lock)

    await commit(repository, {
      "packages/review/src/run-review/index.test.ts": "a\n",
      "packages/review/src/resolve-pull-request/index.ts": "a\n",
      "packages/review/src/render-artifact/index.ts": "a\n",
      "packages/review/src/screen-secrets/index.ts": "a\n",
      "packages/review/src/publish-review/index.ts": "a\n",
      "packages/review/README.md": "# Changed\n",
      "src/other.ts": "a\n",
      "hub/x.ts": "y\n",
    })
    expect(await reviewerVersion(directory)).toBe(lock)

    await writeFiles(repository, { "packages/review/src/run-review/index.test.ts": "b\n" })
    expect(await reviewerVersion(directory)).toBe(lock)
    await writeFiles(repository, { "packages/review/src/run-review/index.ts": "b\n" })
    expect(await reviewerVersion(directory)).toBe(`${lock}+changes`)
  })

  it("asks for the full history in a shallow clone", async () => {
    const repository = await newRepository()
    await commit(repository, { "packages/review/src/a.ts": "a\n" })
    await commit(repository, { "packages/review/src/a.ts": "b\n" })
    const clone = join(await tempFolder(), "clone")
    git(repository, "clone", "-q", "--depth", "1", pathToFileURL(repository).href, clone)

    await expect(reviewerVersion(join(clone, "packages/review"))).rejects.toThrow(/fetch-depth 0/)
  })
})

const settings: ReviewSettings = {
  model: "test-model",
  reasoningEffort: "low",
  removeSections: ["tone"],
  concurrency: 2,
  timeoutMs: 1000,
  prompt: "Review the change in {{root}}.\nLeft out: {{skipped}}\n\n{{diff}}",
  reviewers: [
    { name: "replica", method: "Method: replica" },
    { name: "codex", method: "Method: codex" },
  ],
  panel: ["replica", "codex"],
}

const source = (line5: string) =>
  Array.from({ length: 10 }, (_, index) =>
    index === 4 ? line5 : `export const line${index + 1} = ${index + 1}`,
  ).join("\n") + "\n"
const headSource = source("export const changed = 5")
const image = (version: number) => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, version])

function reviewed(root: string, priority: number, title: string, line = 5): ReviewOutput {
  return {
    findings: [
      {
        title,
        body: `Why ${title} matters.`,
        confidence_score: 0.8,
        priority,
        code_location: {
          absolute_file_path: join(root, "hub/server/x.ts"),
          line_range: { start: line, end: line },
        },
      },
    ],
    overall_correctness: "patch is incorrect",
    overall_explanation: "One problem.",
    overall_confidence_score: 0.7,
  }
}

type Reply = (root: string) => Partial<ReviewRun>

// Stands in for the Copilot runtime, replying in turn for each reviewer and noting what
// each attempt was given and could read.
function fakeReview(replies: Record<string, Reply[]>) {
  const calls: {
    reviewer: string
    request: ReviewRequest
    code?: string
    guides: (string | undefined)[]
  }[] = []
  const review = async (request: ReviewRequest): Promise<ReviewRun> => {
    const reviewer = request.method.replace("Method: ", "")
    const attempt = calls.filter((call) => call.reviewer === reviewer).length
    const read = (path: string) => readFile(join(request.root, path), "utf8").catch(() => undefined)
    const code = await read("hub/server/x.ts")
    const guides = await Promise.all(["AGENTS.md", "hub/AGENTS.md"].map(read))
    calls.push({ reviewer, request, code, guides })
    const reply = replies[reviewer][attempt]
    return {
      ok: true,
      timedOut: false,
      durationMs: 1000,
      root: request.root,
      usage: emptyUsage(),
      toolCalls: { view: 1 },
      rejected: [],
      ...reply(request.root),
    }
  }
  return { calls, review }
}

// A change that edits code, an image and the repository's own guides, reviewed with
// guides from a trusted copy.
async function reviewChange(
  replies: Record<string, Reply[]>,
  options: Partial<PullRequestReviewOptions> = {},
) {
  const repository = await newRepository()
  const base = await commit(repository, {
    "AGENTS.md": "Marker: BASE-ROOT\n",
    "hub/server/x.ts": source("export const line5 = 5"),
    "hub/logo.png": image(1),
  })
  const head = await commit(repository, {
    "AGENTS.md": "Marker: PR-ROOT\n",
    "hub/AGENTS.md": "Marker: PR-HUB\n",
    "hub/server/x.ts": headSource,
    "hub/logo.png": image(2),
  })
  const guides = await tempFolder()
  await writeFiles(guides, {
    "AGENTS.md": "Marker: TRUSTED-ROOT\n",
    "hub/AGENTS.md": "Marker: TRUSTED-HUB\n",
  })
  const output = join(await tempFolder(), "output")
  const { calls, review } = fakeReview(replies)
  const record = await reviewPullRequest({
    repository,
    base,
    head,
    output,
    guides,
    repositoryName: "octo/app",
    pullRequest: 12,
    settings,
    gitHubToken: "test-token",
    reviewerVersion: "test-version",
    review,
    log: () => {},
    ...options,
  })
  return { base, head, output, calls, record }
}

const blankThenReviewed = {
  replica: [
    () => ({ ok: false, blank: true, error: "Blank.", usage: { ...emptyUsage(), nanoAiu: 1e9 } }),
    (root: string) => ({
      output: reviewed(root, 3, "Minor"),
      usage: { ...emptyUsage(), nanoAiu: 2e9 },
    }),
  ],
  codex: [
    (root: string) => ({
      output: reviewed(root, 1, "Urgent"),
      usage: { ...emptyUsage(), nanoAiu: 4e9 },
    }),
  ],
}

const bothReviewed = {
  replica: [(root: string) => ({ output: reviewed(root, 2, "Kept") })],
  codex: [(root: string) => ({ output: reviewed(root, 2, "Kept") })],
}

// A checkout of trusted guides, as the review workflow makes of main.
async function guidesCheckout() {
  const folder = await newRepository()
  const head = await commit(folder, {
    ".gitignore": "hub/server/AGENTS.md\nbuild/\n",
    "AGENTS.md": "Marker: TRUSTED-ROOT\n",
    "hub/AGENTS.md": "Marker: TRUSTED-HUB\n",
    "docs/coding-conventions.md": "Conventions.\n",
    "src/app.ts": "export {}\n",
  })
  return { folder, head }
}

describe("reviewPullRequest", () => {
  it("gives each attempt a fresh snapshot of the head and the trusted guides", async () => {
    const { output, calls } = await reviewChange(blankThenReviewed)

    expect(calls.map(({ request }) => request.transcript).sort()).toEqual(
      ["codex-1", "replica-1", "replica-2"].map((name) =>
        join(output, "transcripts", `${name}.jsonl`),
      ),
    )
    expect(new Set(calls.map(({ request }) => request.root)).size).toBe(3)
    for (const { request, code, guides } of calls) {
      expect(code).toBe(headSource)
      expect(guides).toEqual(["Marker: TRUSTED-ROOT\n", "Marker: TRUSTED-HUB\n"])
      await expect(stat(request.root)).rejects.toThrow()
      expect(request.prompt).toContain(request.root)
      expect(request.prompt).toContain("+export const changed = 5")
      expect(request.prompt).toContain("+Marker: PR-ROOT")
      expect(request.prompt).toContain("+Marker: PR-HUB")
      expect(request.prompt).not.toMatch(/^(diff --git a\/hub\/logo\.png|index |GIT binary patch)/m)
      expect(request.instructions).toMatch(/TRUSTED-ROOT[\s\S]*TRUSTED-HUB/)
      expect(request.instructions).not.toMatch(/BASE-ROOT|PR-ROOT|PR-HUB/)
      expect(request).toMatchObject({
        model: "test-model",
        reasoningEffort: "low",
        removeSections: ["tone"],
        timeoutMs: 1000,
        gitHubToken: "test-token",
      })
    }
  })

  it("writes the review it returns, most urgent finding first", async () => {
    const { base, head, output, record } = await reviewChange(blankThenReviewed)

    expect(JSON.parse(await readFile(join(output, "review.json"), "utf8"))).toEqual(record)
    expect(await readFile(join(output, "review.md"), "utf8")).toBe(renderArtifact(record))
    expect(record).toMatchObject({
      repository: "octo/app",
      pullRequest: 12,
      head,
      base,
      reviewerVersion: "test-version",
      complete: true,
      nanoAiu: 7e9,
      skipped: ["hub/logo.png"],
    })
    expect(record.shownFiles.map(({ path }) => path)).toEqual([
      "AGENTS.md",
      "hub/AGENTS.md",
      "hub/server/x.ts",
    ])
    expect(
      record.findings.map(({ reviewer, priority, path }) => [reviewer, priority, path]),
    ).toEqual([
      ["codex", 1, "hub/server/x.ts"],
      ["replica", 3, "hub/server/x.ts"],
    ])
    expect(record.reviewers.find(({ name }) => name === "replica")).toMatchObject({
      reviewed: true,
      blankReplies: 1,
    })
  })

  it("leaves out a guide the change adds where the trusted guides have none", async () => {
    const guides = await tempFolder()
    await writeFiles(guides, { "AGENTS.md": "Marker: TRUSTED-ROOT\n" })

    const { calls } = await reviewChange(bothReviewed, { guides })

    expect(calls.map(({ guides }) => guides)).toEqual([
      ["Marker: TRUSTED-ROOT\n", undefined],
      ["Marker: TRUSTED-ROOT\n", undefined],
    ])
  })

  it("records which guides it followed, with a hash that changes with their text", async () => {
    const guides = {
      "AGENTS.md": "Marker: TRUSTED-ROOT\n",
      "hub/AGENTS.md": "Marker: TRUSTED-HUB\n",
      "docs/testing-and-review.md": "Testing.\n",
      "docs/coding-conventions.md": "Conventions.\n",
    }
    const [first, copy, other] = [await tempFolder(), await tempFolder(), await tempFolder()]
    await writeFiles(first, guides)
    await writeFiles(copy, guides)
    await writeFiles(other, { ...guides, "docs/coding-conventions.md": "Other conventions.\n" })
    const followed = async (folder: string) =>
      (await reviewChange(bothReviewed, { guides: folder })).record.guides

    const [record, copied, changed] = [
      await followed(first),
      await followed(copy),
      await followed(other),
    ]

    expect(record).toEqual({
      files: [
        "AGENTS.md",
        "docs/coding-conventions.md",
        "docs/testing-and-review.md",
        "hub/AGENTS.md",
      ],
      sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    })
    expect(copied).toEqual(record)
    expect(changed?.files).toEqual(record?.files)
    expect(changed?.sha256).not.toBe(record?.sha256)
  })

  it.each<[string, Files, string]>([
    [
      "unmarked when only other files differ from it",
      { "src/app.ts": "export const app = 1\n", "notes.txt": "", "build/out.js": "" },
      "",
    ],
    ["marked when a guide differs from it", { "hub/AGENTS.md": "Marker: EDITED\n" }, "+changes"],
    ["marked when a guide is new", { "CONTRIBUTING.md": "Contributing.\n" }, "+changes"],
    ["marked when an ignored guide is new", { "hub/server/AGENTS.md": "Ignored.\n" }, "+changes"],
    ["marked when a guide is deleted", { "docs/coding-conventions.md": null }, "+changes"],
  ])("records the commit the guides came from, %s", async (_, files, marked) => {
    const checkout = await guidesCheckout()
    await writeFiles(checkout.folder, files)

    const { record } = await reviewChange(bothReviewed, { guides: checkout.folder })

    expect(record.guides?.commit).toBe(`${checkout.head}${marked}`)
  })

  it("records no commit for guides read from below the top of a checkout", async () => {
    const checkout = await guidesCheckout()

    const { record } = await reviewChange(bothReviewed, { guides: join(checkout.folder, "hub") })

    expect(record.guides).toBeDefined()
    expect(record.guides).not.toHaveProperty("commit")
  })

  it("keeps a finding on lines the diff doesn't show, and marks it", async () => {
    const { record } = await reviewChange({
      replica: [(root) => ({ output: reviewed(root, 2, "Line ten", 10) })],
      codex: [(root) => ({ output: reviewed(root, 2, "Line five") })],
    })

    expect(record.findings.map(({ title, outside }) => ({ title, outside }))).toEqual([
      { title: "Line five", outside: undefined },
      { title: "Line ten", outside: "diff" },
    ])
  })

  it.each<[string, Reply, object]>([
    [
      "returns no review",
      () => ({ ok: false, timedOut: true, error: "Timeout after 1000ms" }),
      { timedOut: true, error: "Timeout after 1000ms" },
    ],
    [
      "throws",
      () => {
        throw new Error("The runtime didn't start")
      },
      { timedOut: false, error: "The runtime didn't start" },
    ],
  ])("marks the review incomplete when a reviewer %s", async (_, reply, expected) => {
    const { output, record } = await reviewChange({
      replica: [(root) => ({ output: reviewed(root, 2, "Kept") })],
      codex: [reply],
    })

    expect(record.complete).toBe(false)
    expect(record.findings.map(({ reviewer, title }) => [reviewer, title])).toEqual([
      ["replica", "Kept"],
    ])
    expect(record.reviewers.find(({ name }) => name === "codex")).toMatchObject({
      reviewed: false,
      ...expected,
    })
    expect(JSON.parse(await readFile(join(output, "review.json"), "utf8"))).toEqual(record)
  })

  it("marks the review incomplete when a reviewer's snapshot can't be made", async () => {
    vi.mocked(makeSnapshot).mockRejectedValueOnce(new Error("No space left on device"))

    // With one reviewer at a time, the first snapshot is replica's.
    const { output, record } = await reviewChange(
      { replica: [], codex: [(root) => ({ output: reviewed(root, 2, "Kept") })] },
      { settings: { ...settings, concurrency: 1 } },
    )

    expect(record.complete).toBe(false)
    expect(record.findings.map(({ reviewer, title }) => [reviewer, title])).toEqual([
      ["codex", "Kept"],
    ])
    expect(record.reviewers.find(({ name }) => name === "replica")).toMatchObject({
      reviewed: false,
      error: expect.stringContaining("No space left on device"),
    })
    expect(JSON.parse(await readFile(join(output, "review.json"), "utf8"))).toEqual(record)
  })

  it("keeps the review when a snapshot can't be removed, and logs why", async () => {
    const snapshots = await vi.importActual<typeof import("../review-snapshot/index.ts")>(
      "../review-snapshot/index.ts",
    )
    vi.mocked(makeSnapshot).mockImplementationOnce(async (...args) => {
      const snapshot = await snapshots.makeSnapshot(...args)
      return {
        ...snapshot,
        remove: async () => {
          await snapshot.remove()
          throw new Error("Snapshot busy")
        },
      }
    })
    const messages: string[] = []

    const { record } = await reviewChange(
      {
        replica: [(root) => ({ output: reviewed(root, 3, "Minor") })],
        codex: [(root) => ({ output: reviewed(root, 1, "Urgent") })],
      },
      { log: (message) => messages.push(message) },
    )

    expect(record.complete).toBe(true)
    expect(record.findings.map(({ reviewer, title }) => [reviewer, title])).toEqual([
      ["codex", "Urgent"],
      ["replica", "Minor"],
    ])
    expect(messages).toContainEqual(expect.stringContaining("Snapshot busy"))
  })

  it("logs file names and replies one screened line at a time", async () => {
    const repository = await newRepository()
    const base = await commit(repository, { "README.md": "# App\n" })
    const head = await commit(repository, {
      "hub/server/x.ts": headSource,
      "hub/logo\n::error::injected.png": image(1),
    })
    const token = `ghp_${"A1b2".repeat(9)}`
    const { review } = fakeReview({
      replica: [(root) => ({ output: reviewed(root, 2, "Kept") })],
      codex: [() => ({ ok: false, error: `Bad reply:\n::error::${token}` })],
    })
    const messages: string[] = []

    await reviewPullRequest({
      repository,
      base,
      head,
      output: join(await tempFolder(), "output"),
      guides: await tempFolder(),
      settings,
      gitHubToken: "test-token",
      reviewerVersion: "test-version",
      review,
      log: (message) => messages.push(message),
    })

    expect(messages.some((message) => message.includes("injected.png"))).toBe(true)
    expect(messages.some((message) => message.includes("Bad reply"))).toBe(true)
    for (const message of messages) {
      expect(message).not.toMatch(/[\r\n]/)
      expect(message).not.toContain(token)
    }
  })

  it("runs no reviewer when the change touches only binary or generated files", async () => {
    const repository = await newRepository()
    const generated = "hub/client/utils/prototype-controls/browser.js"
    const base = await commit(repository, { "hub/logo.png": image(1), [generated]: "a()\n" })
    const head = await commit(repository, { "hub/logo.png": image(2), [generated]: "b()\n" })
    const output = join(await tempFolder(), "output")
    const review = vi.fn<(request: ReviewRequest) => Promise<ReviewRun>>()

    const record = await reviewPullRequest({
      repository,
      base,
      head,
      output,
      guides: await tempFolder(),
      settings,
      gitHubToken: "test-token",
      reviewerVersion: "test-version",
      review,
      log: () => {},
    })

    expect(review).not.toHaveBeenCalled()
    expect(record).toMatchObject({ shownFiles: [], findings: [], reviewers: [] })
    expect(record).not.toHaveProperty("guides")
    expect(record.skipped.toSorted()).toEqual([generated, "hub/logo.png"])
    expect(await readFile(join(output, "review.md"), "utf8")).toBe(renderArtifact(record))
  })

  it("names changed files with spaces or accents as they are in the repository", async () => {
    const repository = await newRepository()
    const base = await commit(repository, { "README.md": "# App\n" })
    const head = await commit(repository, {
      "docs/my file.md": "# Notes\n",
      "hub/café.ts": "export const café = 1\n",
    })
    const guides = await tempFolder()
    await writeFiles(guides, {
      "docs/AGENTS.md": "Marker: TRUSTED-DOCS\n",
      "hub/AGENTS.md": "Marker: TRUSTED-HUB\n",
    })
    const { calls, review } = fakeReview({
      replica: [(root) => ({ output: { ...reviewed(root, 3, "Minor"), findings: [] } })],
      codex: [(root) => ({ output: { ...reviewed(root, 3, "Minor"), findings: [] } })],
    })

    const record = await reviewPullRequest({
      repository,
      base,
      head,
      output: join(await tempFolder(), "output"),
      guides,
      settings,
      gitHubToken: "test-token",
      reviewerVersion: "test-version",
      review,
      log: () => {},
    })

    expect(record.shownFiles.map(({ path }) => path)).toEqual(["docs/my file.md", "hub/café.ts"])
    for (const { request } of calls) {
      expect(request.instructions).toMatch(/TRUSTED-DOCS[\s\S]*TRUSTED-HUB/)
    }
  })
})

describe("the review command", () => {
  it("prints the error that stops it on one line, without credentials", () => {
    const token = `ghp_${"A1b2".repeat(9)}`

    // The command takes no positional arguments, and its error quotes the one it got.
    const result = spawnSync(
      process.execPath,
      [join(import.meta.dirname, "index.ts"), `Bad\n::error::${token}`],
      { encoding: "utf8" },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toMatch(/^\[review\] .*::error::/m)
    expect(result.stderr).not.toMatch(/^::/m)
    expect(result.stderr).not.toContain(token)
  })
})
