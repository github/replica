import {
  lstat,
  mkdtemp,
  mkdir,
  readFile,
  realpath,
  rm,
  symlink,
  truncate,
  writeFile,
} from "node:fs/promises"
import { join } from "node:path"

import { describe, expect, it, onTestFinished, vi } from "vitest"

import { prepareFlowUpload } from "./index"

const limit = vi.hoisted(() => vi.fn())
const mergeBase = vi.hoisted(() => ({ commit: "d".repeat(40) }))
const readPullRequest = vi.hoisted(() =>
  vi.fn((command: string) =>
    Promise.resolve({
      stdout:
        command === "git"
          ? `${mergeBase.commit}\n`
          : JSON.stringify({
              state: "OPEN",
              headRefOid: "a".repeat(40),
              baseRefOid: "f".repeat(40),
            }),
      stderr: "",
    }),
  ),
)
const headSha = "a".repeat(40)
vi.mock("../read-video-upload-limit/index.ts", () => ({ readVideoUploadLimit: limit }))
vi.mock("node:child_process", async () => {
  const { promisify } = await import("node:util")
  function execFile() {
    throw new Error("Use the promisified command.")
  }
  return {
    execFile: Object.assign(execFile, {
      [promisify.custom]: readPullRequest,
    }),
  }
})

async function fixture() {
  const root = await realpath(await mkdtemp(join(import.meta.dirname, ".flow-upload-test-")))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const revision = { commit: headSha, dirty: true, fingerprint: "b".repeat(64) }
  await writeFile(
    join(root, "run.json"),
    JSON.stringify({
      version: 1,
      startedAt: "2026-01-01",
      finishedAt: "2026-01-01",
      before: revision,
      after: revision,
      status: "passed",
      stable: true,
    }),
  )
  const journey = {
    id: "create",
    title: "Create from a template",
    status: "passed",
    viewport: { width: 1280, height: 720 },
    theme: "light",
    screenshots: [{ file: "media/outcome.png", label: "Copied prompt" }],
    video: "media/flow.mp4",
    duration: 2,
  }
  await mkdir(join(root, "create/media"), { recursive: true })
  await mkdir(join(root, "create/diagnostics"))
  await writeFile(join(root, "create/journey.json"), JSON.stringify(journey))
  await writeFile(join(root, "create/media/outcome.png"), "image")
  await writeFile(join(root, "create/media/flow.mp4"), "video")
  await writeFile(join(root, "create/diagnostics/trace.zip"), "private diagnostic")
  limit.mockResolvedValue({ bytes: 100_000_000, reason: "Paid plan." })
  return { root, journey }
}

type RunFixture = {
  before: { commit: string; dirty: boolean; fingerprint: string }
  after: { commit: string; dirty: boolean; fingerprint: string }
  head?: string
}

const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const mp4Signature = Buffer.from([
  0x00, 0x00, 0x00, 0x14, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x00, 0x00,
  0x69, 0x73, 0x6f, 0x32,
])

async function prepareStrictFixture() {
  const { root } = await fixture()
  const run = JSON.parse(await readFile(join(root, "run.json"), "utf8")) as RunFixture
  run.before.dirty = false
  run.after.dirty = false
  run.head = headSha
  await writeFile(join(root, "run.json"), JSON.stringify(run))
  await writeFile(join(root, "create/media/outcome.png"), pngSignature)
  await writeFile(join(root, "create/media/flow.mp4"), mp4Signature)
  return root
}

async function writeStrictJourney(root: string, id: string, screenshotCount: number) {
  const directory = join(root, id)
  const media = join(directory, "media")
  const screenshots = Array.from({ length: screenshotCount }, (_, index) => ({
    file: `media/checkpoint-${index}.png`,
    label: `Checkpoint ${index}`,
  }))
  await mkdir(media, { recursive: true })
  await Promise.all(screenshots.map(({ file }) => writeFile(join(directory, file), pngSignature)))
  await writeFile(join(media, "flow.mp4"), mp4Signature)
  await writeFile(
    join(directory, "journey.json"),
    JSON.stringify({
      id,
      title: id,
      status: "passed",
      viewport: { width: 1280, height: 720 },
      theme: "light",
      screenshots,
      video: "media/flow.mp4",
      duration: 2,
    }),
  )
}

describe("prepareFlowUpload()", () => {
  it("prepares only public media and labels dirty runs without posting a comment", async () => {
    const { root } = await fixture()
    const prepared = await prepareFlowUpload("https://github.com/team/app/pull/12", root)
    expect(prepared.attachments).toEqual([
      join(root, "create/media/outcome.png"),
      join(root, "create/media/flow.mp4"),
    ])
    const body = await readFile(prepared.bodyFile, "utf8")
    expect(body).toContain("Uncommitted changes: **yes**")
    expect(body).toContain("not evidence for this PR's exact head")
    expect(body).not.toContain("private diagnostic")
    expect(body).not.toContain(root)
  })

  it("rejects a video exceeding the detected limit instead of trimming it", async () => {
    const { root } = await fixture()
    limit.mockResolvedValue({ bytes: 4, reason: "Detected limit." })
    await expect(prepareFlowUpload("https://github.com/team/app/pull/12", root)).rejects.toThrow(
      "limit 4",
    )
    expect(await readFile(join(root, "create/media/flow.mp4"), "utf8")).toBe("video")
  })

  it.each(["failed", "running"])("rejects a %s journey even when files exist", async (status) => {
    const { root, journey } = await fixture()
    await writeFile(join(root, "create/journey.json"), JSON.stringify({ ...journey, status }))
    await expect(prepareFlowUpload("https://github.com/team/app/pull/12", root)).rejects.toThrow(
      "incomplete or failed",
    )
  })

  it("rejects a symlink instead of attaching files from outside the run", async () => {
    const { root } = await fixture()
    const video = join(root, "create/media/flow.mp4")
    await rm(video)
    await symlink(join(root, "create/diagnostics/trace.zip"), video)
    await expect(prepareFlowUpload("https://github.com/team/app/pull/12", root)).rejects.toThrow(
      "regular files",
    )
  })

  it("accepts a clean exact-head run with PNG and MP4 signatures in strict mode", async () => {
    const root = await prepareStrictFixture()

    await expect(
      prepareFlowUpload("https://github.com/team/app/pull/12", root, {
        expectedHead: headSha,
      }),
    ).resolves.toMatchObject({
      pr: "https://github.com/team/app/pull/12",
      attachments: [join(root, "create/media/outcome.png"), join(root, "create/media/flow.mp4")],
    })
    expect(readPullRequest).not.toHaveBeenCalled()
    expect(limit).not.toHaveBeenCalled()
  })

  it("prepares all automatic media when separate journeys exceed the combined attachment limit", async () => {
    const root = await prepareStrictFixture()
    await rm(join(root, "create"), { recursive: true })
    await writeStrictJourney(root, "canvas-controls", 26)
    await writeStrictJourney(root, "canvas-pick-and-polish", 26)

    const prepared = await prepareFlowUpload("https://github.com/team/app/pull/12", root, {
      expectedHead: headSha,
    })

    expect(prepared.attachments).toHaveLength(54)
    expect(prepared.journeys.map(({ id, attachments }) => [id, attachments.length])).toEqual([
      ["canvas-controls", 27],
      ["canvas-pick-and-polish", 27],
    ])
    const [controlsBody, pickAndPolishBody] = await Promise.all(
      prepared.journeys.map(({ bodyFile }) => readFile(bodyFile, "utf8")),
    )
    expect(controlsBody).toContain("./canvas-controls/media/checkpoint-0.png")
    expect(controlsBody).not.toContain("canvas-pick-and-polish")
    expect(pickAndPolishBody).toContain("./canvas-pick-and-polish/media/checkpoint-0.png")
    expect(pickAndPolishBody).not.toContain("canvas-controls")
  })

  it("keeps the combined comment limit and output for an oversized manual journey", async () => {
    const root = await prepareStrictFixture()
    await rm(join(root, "create"), { recursive: true })
    await writeStrictJourney(root, "large-journey", 50)

    await expect(prepareFlowUpload("https://github.com/team/app/pull/12", root)).rejects.toThrow(
      "GitHub accepts at most 50 attachments per comment.",
    )
    await expect(readFile(join(root, "comment-large-journey.md"))).rejects.toThrow("ENOENT")
  })

  it("replaces linked output files without changing their targets", async () => {
    const root = await prepareStrictFixture()
    const outside = join(root, "create/diagnostics/trace.zip")
    const outputs = [
      join(root, "comment-create.md"),
      join(root, "comment.md"),
      join(root, "upload.json"),
    ]
    await Promise.all(outputs.map((output) => symlink(outside, output)))

    await expect(
      prepareFlowUpload("https://github.com/team/app/pull/12", root, { expectedHead: headSha }),
    ).resolves.toMatchObject({ pr: "https://github.com/team/app/pull/12" })
    expect(await readFile(outside, "utf8")).toBe("private diagnostic")
    for (const output of outputs) {
      expect((await lstat(output)).isSymbolicLink()).toBe(false)
    }
    expect(await readFile(outputs[0]!, "utf8")).toContain("Create from a template")
    expect(await readFile(outputs[1]!, "utf8")).toContain("Create from a template")
    expect(JSON.parse(await readFile(outputs[2]!, "utf8"))).toMatchObject({
      pr: "https://github.com/team/app/pull/12",
    })
  })

  it("overwrites regular existing output files", async () => {
    const root = await prepareStrictFixture()
    const outputs = [
      join(root, "comment-create.md"),
      join(root, "comment.md"),
      join(root, "upload.json"),
    ]
    await Promise.all(outputs.map((output) => writeFile(output, "old output")))

    await prepareFlowUpload("https://github.com/team/app/pull/12", root, {
      expectedHead: headSha,
    })

    expect(await readFile(outputs[0]!, "utf8")).toContain("Create from a template")
    expect(await readFile(outputs[1]!, "utf8")).toContain("Create from a template")
    expect(JSON.parse(await readFile(outputs[2]!, "utf8"))).toMatchObject({
      pr: "https://github.com/team/app/pull/12",
    })
  })

  it("rejects an automatic journey that still exceeds 50 attachments", async () => {
    const root = await prepareStrictFixture()
    await rm(join(root, "create"), { recursive: true })
    await writeStrictJourney(root, "large-journey", 50)

    await expect(
      prepareFlowUpload("https://github.com/team/app/pull/12", root, { expectedHead: headSha }),
    ).rejects.toThrow("GitHub accepts at most 50 attachments per PR Artifact.")
  })

  it("rejects an automatic PR Artifact video one byte over 10 MB", async () => {
    const root = await prepareStrictFixture()
    await truncate(join(root, "create/media/flow.mp4"), 10_000_001)

    await expect(
      prepareFlowUpload("https://github.com/team/app/pull/12", root, { expectedHead: headSha }),
    ).rejects.toThrow("flow.mp4 is 10000001 bytes; limit 10000000")
  })

  it.each([
    ["dirty before recording", (run: RunFixture) => (run.before.dirty = true)],
    ["dirty after recording", (run: RunFixture) => (run.after.dirty = true)],
    ["a mismatched requested PR head", (run: RunFixture) => (run.head = "c".repeat(40))],
    ["a mismatched before commit", (run: RunFixture) => (run.before.commit = "c".repeat(40))],
    ["a mismatched after commit", (run: RunFixture) => (run.after.commit = "c".repeat(40))],
    [
      "a changed checkout fingerprint",
      (run: RunFixture) => (run.after.fingerprint = "c".repeat(64)),
    ],
  ])("rejects strict mode with %s", async (_description, mutate) => {
    const root = await prepareStrictFixture()
    const run = JSON.parse(await readFile(join(root, "run.json"), "utf8")) as RunFixture
    mutate(run)
    await writeFile(join(root, "run.json"), JSON.stringify(run))

    await expect(
      prepareFlowUpload("https://github.com/team/app/pull/12", root, {
        expectedHead: headSha,
      }),
    ).rejects.toThrow()
  })

  it.each([
    ["PNG", "create/media/outcome.png", Buffer.from("not a PNG")],
    ["MP4", "create/media/flow.mp4", Buffer.from("not an MP4")],
  ])("rejects a malformed %s signature in strict mode", async (_format, path, bytes) => {
    const root = await prepareStrictFixture()
    await writeFile(join(root, path), bytes)

    await expect(
      prepareFlowUpload("https://github.com/team/app/pull/12", root, {
        expectedHead: headSha,
      }),
    ).rejects.toThrow()
  })

  describe("with journey notes", () => {
    const pr = "https://github.com/team/app/pull/12"
    const baseSha = "d".repeat(40)
    const notes = {
      create: {
        why: "Covers creating a prototype from a template.",
        changes: [{ checkpoint: "outcome", text: "The copied prompt names the template." }],
        notShown: ["The template gallery loads faster."],
        watch: "The prompt text after copying.",
      },
    }

    async function baseRun(commit = baseSha) {
      const root = await realpath(await mkdtemp(join(import.meta.dirname, ".flow-upload-base-")))
      onTestFinished(() => rm(root, { recursive: true, force: true }))
      const revision = { commit, dirty: false, fingerprint: "e".repeat(64) }
      await writeFile(
        join(root, "run.json"),
        JSON.stringify({
          version: 1,
          startedAt: "2026-01-01",
          finishedAt: "2026-01-01",
          before: revision,
          after: revision,
          status: "passed",
          stable: true,
        }),
      )
      await mkdir(join(root, "create/media"), { recursive: true })
      await writeFile(
        join(root, "create/journey.json"),
        JSON.stringify({
          id: "create",
          title: "Create from a template",
          status: "passed",
          viewport: { width: 1280, height: 720 },
          theme: "light",
          screenshots: [{ file: "media/outcome.png", label: "Copied prompt" }],
        }),
      )
      await writeFile(join(root, "create/media/outcome.png"), pngSignature)
      return root
    }

    it("explains each change at its named checkpoint", async () => {
      const { root } = await fixture()
      const prepared = await prepareFlowUpload(pr, root, {
        notes: { create: { ...notes.create, changes: [...notes.create.changes] } },
      })
      const body = await readFile(prepared.bodyFile, "utf8")
      expect(body).toContain("**Why:** Covers creating a prototype from a template.")
      expect(body).toContain("- At “Copied prompt”: The copied prompt names the template.")
      expect(body).toContain("- Not shown in this recording: The template gallery loads faster.")
      expect(body).toContain("**Watch for:** The prompt text after copying.")
      expect(body).toContain("No base recording was prepared")
      expect(body.match(/\(\.\/create\/media\/outcome\.png\)/g)).toHaveLength(1)
    })

    it("states when a journey has no visible change", async () => {
      const { root } = await fixture()
      const prepared = await prepareFlowUpload(pr, root, {
        notes: { create: { why: "Covers templates.", changes: [] } },
      })
      expect(await readFile(prepared.bodyFile, "utf8")).toContain(
        "- No visible change in this journey.",
      )
    })

    it.each([
      ["an undescribed journey", {}, "exactly the recorded journeys"],
      [
        "a claim without a recorded checkpoint",
        { create: { ...notes.create, changes: [{ checkpoint: "missing", text: "Changed." }] } },
        "no checkpoint missing",
      ],
    ])("rejects %s", async (_description, journeyNotes, message) => {
      const { root } = await fixture()
      await expect(prepareFlowUpload(pr, root, { notes: journeyNotes })).rejects.toThrow(message)
    })

    it("pairs the changed checkpoint with the base recording without repeating it", async () => {
      const root = await prepareStrictFixture()
      const base = await baseRun()
      const prepared = await prepareFlowUpload(pr, root, {
        notes,
        before: { directories: [base] },
      })
      const copy = join(root, "_base/create/media/outcome.png")
      expect(prepared.attachments).toEqual([
        copy,
        join(root, "create/media/outcome.png"),
        join(root, "create/media/flow.mp4"),
      ])
      expect(await readFile(copy)).toEqual(pngSignature)
      const body = await readFile(prepared.bodyFile, "utf8")
      expect(body).toContain(
        "| ![Before: Copied prompt](./_base/create/media/outcome.png) | ![After: Copied prompt](./create/media/outcome.png) |",
      )
      expect(body).toContain("| Before (`ddddddd`) | After (`aaaaaaa`) |")
      expect(body.match(/\(\.\/create\/media\/outcome\.png\)/g)).toHaveLength(1)
    })

    it("accepts a base recording that was itself prepared before", async () => {
      const root = await prepareStrictFixture()
      const base = await baseRun()
      await mkdir(join(base, "_base/create/media"), { recursive: true })
      await writeFile(join(base, "_base/create/media/outcome.png"), pngSignature)
      const prepared = await prepareFlowUpload(pr, root, { notes, before: { directories: [base] } })
      expect(prepared.attachments).toContain(join(root, "_base/create/media/outcome.png"))
    })

    it("keeps the previous comparison when a later preparation fails", async () => {
      const root = await prepareStrictFixture()
      const base = await baseRun()
      await prepareFlowUpload(pr, root, { notes, before: { directories: [base] } })
      const comment = await readFile(join(root, "comment.md"), "utf8")
      const misspelled = {
        create: { ...notes.create, changes: [{ checkpoint: "outcom", text: "Changed." }] },
      }
      await expect(
        prepareFlowUpload(pr, root, { notes: misspelled, before: { directories: [base] } }),
      ).rejects.toThrow("no checkpoint outcom")
      expect(await readFile(join(root, "comment.md"), "utf8")).toBe(comment)
      expect(await readFile(join(root, "_base/create/media/outcome.png"))).toEqual(pngSignature)
    })

    it("keeps a checkpoint label containing a pipe inside its table cells", async () => {
      const root = await prepareStrictFixture()
      const journeyFile = join(root, "create/journey.json")
      const journey = JSON.parse(await readFile(journeyFile, "utf8")) as {
        screenshots: { label: string }[]
      }
      journey.screenshots[0]!.label = "Light | Dark"
      await writeFile(journeyFile, JSON.stringify(journey))
      const base = await baseRun()
      const prepared = await prepareFlowUpload(pr, root, { notes, before: { directories: [base] } })
      expect(await readFile(prepared.bodyFile, "utf8")).toContain(
        "| ![Before: Light \\| Dark](./_base/create/media/outcome.png) | ![After: Light \\| Dark](./create/media/outcome.png) |",
      )
    })

    it("rejects a clean base recording of a commit other than the PR's merge base", async () => {
      const root = await prepareStrictFixture()
      const base = await baseRun()
      mergeBase.commit = "c".repeat(40)
      onTestFinished(() => {
        mergeBase.commit = baseSha
      })
      await expect(
        prepareFlowUpload(pr, root, { notes, before: { directories: [base] } }),
      ).rejects.toThrow(`clean, successful runs of commit ${"c".repeat(40)}`)
      expect(readPullRequest).toHaveBeenCalledWith(
        "git",
        ["merge-base", "f".repeat(40), headSha],
        expect.anything(),
      )
    })

    it("rejects a comparison against a dirty head recording", async () => {
      const { root } = await fixture()
      const base = await baseRun()
      await expect(
        prepareFlowUpload(pr, root, { notes, before: { directories: [base] } }),
      ).rejects.toThrow("clean recording of the exact PR head")
    })
  })
})
