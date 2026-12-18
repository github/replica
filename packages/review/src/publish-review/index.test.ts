import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"

import {
  artifactByteLimit,
  publishReview,
  type PublishArtifact,
  type ReadPullRequest,
} from "./index.ts"

type PullRequestState = Awaited<ReturnType<ReadPullRequest>>

const repository = "octo/app"
const head = "a".repeat(40)

const openPullRequest: PullRequestState = {
  state: "open",
  draft: false,
  headSha: head,
  baseRef: "main",
  headRepository: repository,
  baseRepository: repository,
}

const folders: string[] = []

afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })))
})

// A folder holding a review, by default of pull request #12 at the head.
async function reviewFolder(markdown: string, record = { pullRequest: 12, head }) {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "publish-review-")))
  folders.push(folder)
  await writeFile(join(folder, "review.json"), JSON.stringify(record))
  await writeFile(join(folder, "review.md"), markdown)
  return folder
}

// Stands in for GitHub, keeping each body as it was when published.
function fakeGitHub(current = openPullRequest) {
  const bodies: string[] = []
  const read = vi.fn<ReadPullRequest>(async () => current)
  const publish = vi.fn<PublishArtifact>(async ({ bodyFile }) => {
    bodies.push(await readFile(bodyFile, "utf8"))
  })
  const warn = vi.fn()
  return { bodies, read, publish, warn, options: { repository, read, publish, warn } }
}

describe("publishReview", () => {
  it("publishes the review without credentials, tied to the head it reviewed", async () => {
    const folder = await reviewFolder(
      `# AI review\n\nThe test signs in with ghp_${"A".repeat(36)}.\n`,
    )
    const github = fakeGitHub()

    expect(await publishReview(12, folder, head, "main", github.options)).toMatchObject({
      published: true,
    })
    expect(github.read).toHaveBeenCalledWith(12, repository)
    expect(github.publish).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ number: 12, repository, head }),
    )
    expect(github.bodies).toEqual(["# AI review\n\nThe test signs in with [redacted].\n"])
    expect(github.warn).toHaveBeenCalledOnce()
  })

  it.each([
    ["another pull request", { pullRequest: 13, head }],
    ["another head", { pullRequest: 12, head: "b".repeat(40) }],
  ])("refuses a review of %s", async (_, record) => {
    const folder = await reviewFolder("# AI review\n", record)
    const github = fakeGitHub()

    await expect(publishReview(12, folder, head, "main", github.options)).rejects.toThrow()
    expect(github.read).not.toHaveBeenCalled()
    expect(github.publish).not.toHaveBeenCalled()
  })

  it.each(["", "main\nx"])("refuses to publish without a base branch %j", async (baseRef) => {
    const folder = await reviewFolder("# AI review\n")
    const github = fakeGitHub()

    await expect(publishReview(12, folder, head, baseRef, github.options)).rejects.toThrow(
      "Provide the base branch the review was for.",
    )
    expect(github.read).not.toHaveBeenCalled()
    expect(github.publish).not.toHaveBeenCalled()
  })

  it.each([
    ["closed", { state: "closed" }],
    ["a draft again", { draft: true }],
    ["at newer commits", { headSha: "b".repeat(40) }],
    ["on another base branch", { baseRef: "release" }],
    ["from a fork", { headRepository: "fork/app" }],
    ["into a fork", { baseRepository: "fork/app" }],
  ])("leaves the pull request alone when it's %s", async (_, change) => {
    const folder = await reviewFolder("# AI review\n")
    const github = fakeGitHub({ ...openPullRequest, ...change })

    expect(await publishReview(12, folder, head, "main", github.options)).toEqual({
      published: false,
      reason: expect.any(String),
    })
    expect(github.publish).not.toHaveBeenCalled()
  })

  it("limits the review's size in bytes, not characters", async () => {
    const github = fakeGitHub()
    const tooLarge = await reviewFolder("é".repeat(artifactByteLimit / 2 + 1))
    const largest = await reviewFolder("a".repeat(artifactByteLimit))

    await expect(publishReview(12, tooLarge, head, "main", github.options)).rejects.toThrow()
    expect(github.publish).not.toHaveBeenCalled()
    expect(await publishReview(12, largest, head, "main", github.options)).toMatchObject({
      published: true,
    })
  })
})
