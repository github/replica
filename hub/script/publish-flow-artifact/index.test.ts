import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

type ExecutionResult = { stdout: string; stderr: string }
type Execute = (command: string, args: string[]) => Promise<ExecutionResult>
type PreparedJourneyUpload = { id: string; attachments: string[]; bodyFile: string }
type PreparedUpload = {
  attachments: string[]
  bodyFile: string
  journeys: PreparedJourneyUpload[]
}
type PrepareUpload = (
  pr: string,
  directory: string,
  options?: { expectedHead?: string },
) => Promise<PreparedUpload>

const mocks = vi.hoisted(() => ({
  execute: vi.fn<Execute>(),
  prepareFlowUpload: vi.fn<PrepareUpload>(),
}))

vi.mock("node:child_process", async () => {
  const { promisify } = await import("node:util")
  function execFile() {
    throw new Error("Use the promisified command.")
  }
  return {
    execFile: Object.assign(execFile, {
      [promisify.custom]: (command: string, args: string[]) => mocks.execute(command, args),
    }),
  }
})
vi.mock("../prepare-flow-upload/index.ts", () => ({
  prepareFlowUpload: mocks.prepareFlowUpload,
}))

import { publishFlowArtifacts } from "."

const repository = "team/app"
const headSha = "a".repeat(40)
const directory = "run-media"

function pullRequest({
  state = "open",
  sha = headSha,
  headRepository = repository,
  baseRepository = repository,
}: {
  state?: string
  sha?: string
  headRepository?: string | null
  baseRepository?: string | null
} = {}) {
  return {
    state,
    head: { sha, repo: headRepository ? { full_name: headRepository } : null },
    base: { repo: baseRepository ? { full_name: baseRepository } : null },
  }
}

function respondWithPullRequests(
  snapshots: Record<string, ReturnType<typeof pullRequest>[]>,
  events: string[] = [],
) {
  const reads = new Map<string, number>()
  mocks.execute.mockImplementation((command: string, args: string[]) => {
    expect(command).toBe("gh")
    if (args[0] === "api") {
      const number = args[1]!.split("/").at(-1)!
      const index = reads.get(number) ?? 0
      reads.set(number, index + 1)
      events.push(`check:${number}`)
      const candidates = snapshots[number]!
      return Promise.resolve({
        stdout: JSON.stringify(candidates[Math.min(index, candidates.length - 1)]),
        stderr: "",
      })
    }
    if (args[0] === "pr-artifact") {
      events.push(`publish:${args[2]}`)
      return Promise.resolve({ stdout: "", stderr: "" })
    }
    return Promise.reject(new Error(`Unexpected gh command: ${args.join(" ")}`))
  })
}

describe("publishFlowArtifacts()", () => {
  beforeEach(() => {
    vi.stubEnv("GITHUB_REPOSITORY", repository)
    mocks.execute.mockReset()
    mocks.prepareFlowUpload.mockReset()
    mocks.prepareFlowUpload.mockResolvedValue({
      attachments: ["run-media/flow.png"],
      bodyFile: "run-media/comment.md",
      journeys: [
        {
          id: "review",
          attachments: ["run-media/flow.png"],
          bodyFile: "run-media/review.md",
        },
      ],
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it.each([
    ["a closed PR", pullRequest({ state: "closed" })],
    ["a stale head", pullRequest({ sha: "b".repeat(40) })],
    ["a fork head", pullRequest({ headRepository: "fork/app" })],
    ["a different base repository", pullRequest({ baseRepository: "other/app" })],
    ["a missing head repository", pullRequest({ headRepository: null })],
  ])("skips %s before preparing or publishing", async (_description, snapshot) => {
    respondWithPullRequests({ 12: [snapshot] })

    await expect(publishFlowArtifacts([12], directory, headSha)).resolves.toEqual({
      published: false,
      publishedPullRequests: [],
    })
    expect(mocks.prepareFlowUpload).not.toHaveBeenCalled()
    expect(mocks.execute).toHaveBeenCalledTimes(1)
  })

  it.each([
    ["a closed PR", pullRequest({ state: "closed" })],
    ["a changed head", pullRequest({ sha: "b".repeat(40) })],
    ["a fork head", pullRequest({ headRepository: "fork/app" })],
    ["a different base repository", pullRequest({ baseRepository: "other/app" })],
    ["a missing head repository", pullRequest({ headRepository: null })],
  ])(
    "skips publishing when the exact PR association changes during preparation: %s",
    async (_description, afterPreparation) => {
      const events: string[] = []
      respondWithPullRequests({ 12: [pullRequest(), afterPreparation] }, events)
      mocks.prepareFlowUpload.mockImplementation(() => {
        events.push("prepare:12")
        return Promise.resolve({
          attachments: ["run-media/flow.png"],
          bodyFile: "run-media/comment.md",
          journeys: [
            {
              id: "review",
              attachments: ["run-media/flow.png"],
              bodyFile: "run-media/review.md",
            },
          ],
        })
      })

      await expect(publishFlowArtifacts([12], directory, headSha)).resolves.toEqual({
        published: false,
        publishedPullRequests: [],
      })
      expect(events).toEqual(["check:12", "prepare:12", "check:12"])
      expect(mocks.execute).toHaveBeenCalledTimes(2)
      expect(mocks.prepareFlowUpload).toHaveBeenCalledWith(
        "https://github.com/team/app/pull/12",
        directory,
        { expectedHead: headSha },
      )
    },
  )

  it("publishes multiple matching PRs sequentially in one invocation", async () => {
    const events: string[] = []
    let releaseFirstPublish!: () => void
    let markFirstPublishStarted!: () => void
    const firstPublishStarted = new Promise<void>((resolve) => {
      markFirstPublishStarted = resolve
    })
    const firstPublishGate = new Promise<void>((resolve) => {
      releaseFirstPublish = resolve
    })
    const snapshots = {
      12: [pullRequest(), pullRequest()],
      13: [pullRequest(), pullRequest()],
    }
    respondWithPullRequests(snapshots, events)
    mocks.prepareFlowUpload.mockImplementation((pr: string) => {
      const number = pr.split("/").at(-1)!
      events.push(`prepare:${number}`)
      return Promise.resolve({
        attachments: [`run-media/${number}.png`],
        bodyFile: `run-media/${number}.md`,
        journeys: [
          {
            id: "review",
            attachments: [`run-media/${number}.png`],
            bodyFile: `run-media/${number}.md`,
          },
        ],
      })
    })
    mocks.execute.mockImplementation(async (command: string, args: string[]) => {
      expect(command).toBe("gh")
      if (args[0] === "api") {
        const number = args[1]!.split("/").at(-1)!
        const index = events.filter((event) => event === `check:${number}`).length
        events.push(`check:${number}`)
        return { stdout: JSON.stringify(snapshots[number as "12" | "13"][index]!), stderr: "" }
      }
      if (args[0] === "pr-artifact") {
        const number = args[2]!
        events.push(`publish:start:${number}`)
        if (number === "12") {
          markFirstPublishStarted()
          await firstPublishGate
        }
        events.push(`publish:done:${number}`)
        return { stdout: "", stderr: "" }
      }
      throw new Error(`Unexpected gh command: ${args.join(" ")}`)
    })

    const publishing = publishFlowArtifacts([12, 13], directory, headSha)
    await Promise.race([
      firstPublishStarted,
      publishing.then((result) => {
        throw new Error(
          `Publishing finished before the first artifact: ${JSON.stringify({ result, events })}`,
        )
      }),
    ])
    expect(events).not.toContain("check:13")
    releaseFirstPublish()

    await expect(publishing).resolves.toEqual({
      published: true,
      publishedPullRequests: [12, 13],
    })
    expect(events).toEqual([
      "check:12",
      "prepare:12",
      "check:12",
      "publish:start:12",
      "publish:done:12",
      "check:13",
      "prepare:13",
      "check:13",
      "publish:start:13",
      "publish:done:13",
    ])
    const publication = mocks.execute.mock.calls
      .filter(([, args]) => args[0] === "pr-artifact")
      .map(([, args]) => args)
    expect(publication.map((args) => args[2])).toEqual(["12", "13"])
    expect(publication.every((args) => args.includes(headSha))).toBe(true)
    expect(mocks.prepareFlowUpload.mock.calls.map(([, , options]) => options)).toEqual([
      { expectedHead: headSha },
      { expectedHead: headSha },
    ])
  })

  it("publishes journeys separately when their combined media exceeds 50 attachments", async () => {
    respondWithPullRequests({ 12: [pullRequest(), pullRequest()] })
    function journey(id: string): PreparedJourneyUpload {
      return {
        id,
        bodyFile: `run-media/${id}.md`,
        attachments: Array.from({ length: 27 }, (_, index) => `run-media/${id}-${index}.png`),
      }
    }
    mocks.prepareFlowUpload.mockResolvedValue({
      attachments: Array.from({ length: 54 }, (_, index) => `run-media/${index}.png`),
      bodyFile: "run-media/comment.md",
      journeys: [journey("canvas-controls"), journey("canvas-pick-and-polish")],
    })

    await expect(publishFlowArtifacts([12], directory, headSha)).resolves.toEqual({
      published: true,
      publishedPullRequests: [12],
    })

    const publications = mocks.execute.mock.calls
      .filter(([, args]) => args[0] === "pr-artifact")
      .map(([, args]) => args)
    expect(publications).toHaveLength(2)
    expect(publications.map((args) => args[args.indexOf("--name") + 1])).toEqual([
      "Journey evidence CI - canvas-controls",
      "Journey evidence CI - canvas-pick-and-polish",
    ])
    expect(
      publications.map((args) => args.filter((argument) => argument === "--attach").length),
    ).toEqual([27, 27])
  })

  it.each([
    ["a closed PR", pullRequest({ state: "closed" })],
    ["a changed head", pullRequest({ sha: "b".repeat(40) })],
  ])(
    "stops publishing later journeys after %s during an earlier publication",
    async (_description, afterFirstPublication) => {
      const events: string[] = []
      respondWithPullRequests({ 12: [pullRequest(), pullRequest(), afterFirstPublication] }, events)
      mocks.prepareFlowUpload.mockResolvedValue({
        attachments: ["run-media/a.png", "run-media/b.png"],
        bodyFile: "run-media/comment.md",
        journeys: [
          { id: "first", attachments: ["run-media/a.png"], bodyFile: "run-media/first.md" },
          { id: "second", attachments: ["run-media/b.png"], bodyFile: "run-media/second.md" },
        ],
      })

      await expect(publishFlowArtifacts([12], directory, headSha)).resolves.toEqual({
        published: false,
        publishedPullRequests: [],
      })
      expect(events).toEqual(["check:12", "check:12", "publish:12", "check:12"])
    },
  )
})
