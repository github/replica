import { mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, expect, it, onTestFinished, vi } from "vitest"

import { prepareFlowUpload } from "./index"

const limit = vi.hoisted(() => vi.fn())
vi.mock("../read-video-upload-limit/index.ts", () => ({ readVideoUploadLimit: limit }))
vi.mock("node:child_process", async () => {
  const { promisify } = await import("node:util")
  function execFile() {
    throw new Error("Use the promisified command.")
  }
  return {
    execFile: Object.assign(execFile, {
      [promisify.custom]: () =>
        Promise.resolve({
          stdout: JSON.stringify({ state: "OPEN", headRefOid: "a".repeat(40) }),
          stderr: "",
        }),
    }),
  }
})

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "replica-flow-upload-")))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const revision = { commit: "a".repeat(40), dirty: true, fingerprint: "b".repeat(64) }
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
})
