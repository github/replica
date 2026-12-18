import { randomUUID } from "node:crypto"
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"

import { describe, expect, it, onTestFinished } from "vitest"

import { stageFlowEvidence } from "./index"

const head = "a".repeat(40)

async function fixture(commit = head) {
  const root = join(import.meta.dirname, `../../.local/flow-stage-test-${randomUUID()}`)
  const run = join(root, "run")
  const destination = join(root, "staged")
  onTestFinished(() => rm(root, { recursive: true, force: true }))

  async function write(path: string, value: string) {
    const file = join(run, path)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, value)
  }

  const revision = { commit, dirty: false, fingerprint: "b".repeat(64) }
  await write(
    "run.json",
    JSON.stringify({
      version: 1,
      startedAt: "2026-01-01T00:00:00Z",
      finishedAt: "2026-01-01T00:00:10Z",
      before: revision,
      after: revision,
      head,
      stable: true,
      status: "failed",
    }),
  )

  async function journey(id: string, status: "passed" | "failed") {
    await write(
      `${id}/journey.json`,
      JSON.stringify({
        id,
        title: id,
        status,
        viewport: { width: 1280, height: 720 },
        theme: "light",
        screenshots: [{ file: "media/outcome.png", label: "Outcome" }],
        video: "media/flow.mp4",
        duration: 2,
      }),
    )
    await write(`${id}/media/outcome.png`, `${id} image`)
    await write(`${id}/media/flow.mp4`, `${id} video`)
    await write(`${id}/media/undeclared.png`, "undeclared image")
    await write(`${id}/diagnostics/trace.zip`, `${id} trace`)
  }

  return { run, destination, journey }
}

describe("stageFlowEvidence()", () => {
  it("preserves only declared media for passing journeys when another journey fails", async () => {
    const { run, destination, journey } = await fixture()
    await journey("hub-local-sign-in", "passed")
    await journey("canvas-controls", "failed")

    await expect(
      stageFlowEvidence(run, destination, head, ["hub-local-sign-in", "canvas-controls"]),
    ).resolves.toEqual({ passed: ["hub-local-sign-in"], failed: ["canvas-controls"] })

    const passed = join(destination, "passed")
    const media = join(passed, "hub-local-sign-in/media")
    expect((await readdir(media)).toSorted()).toEqual(["flow.mp4", "outcome.png"])
    expect(await readFile(join(media, "flow.mp4"), "utf8")).toBe("hub-local-sign-in video")
    expect(await readdir(passed)).not.toContain("canvas-controls")
    expect(await readdir(join(passed, "hub-local-sign-in"))).not.toContain("diagnostics")
    expect(
      await readFile(
        join(destination, "diagnostics/canvas-controls/diagnostics/trace.zip"),
        "utf8",
      ),
    ).toBe("canvas-controls trace")
  })

  it("reports a selected journey with no recording", async () => {
    const { run, destination } = await fixture()

    await expect(stageFlowEvidence(run, destination, head, ["canvas-controls"])).resolves.toEqual({
      passed: [],
      failed: ["canvas-controls"],
    })
  })

  it.each(["journey.json", "media/outcome.png"])(
    "keeps other media and failure diagnostics when a journey is missing %s",
    async (missing) => {
      const { run, destination, journey } = await fixture()
      await journey("canvas-controls", "passed")
      await journey("hub-local-sign-in", "passed")
      await rm(join(run, "canvas-controls", missing))

      await expect(
        stageFlowEvidence(run, destination, head, ["canvas-controls", "hub-local-sign-in"]),
      ).resolves.toEqual({ passed: ["hub-local-sign-in"], failed: ["canvas-controls"] })

      const passed = join(destination, "passed")
      expect((await readdir(passed)).toSorted()).toEqual(["hub-local-sign-in", "run.json"])
      expect(await readFile(join(passed, "hub-local-sign-in/media/outcome.png"), "utf8")).toBe(
        "hub-local-sign-in image",
      )
      expect(await readFile(join(passed, "hub-local-sign-in/media/flow.mp4"), "utf8")).toBe(
        "hub-local-sign-in video",
      )
      expect(
        await readFile(
          join(destination, "diagnostics/canvas-controls/diagnostics/trace.zip"),
          "utf8",
        ),
      ).toBe("canvas-controls trace")
    },
  )

  it("rejects a checkout from another revision even when the requested head matches", async () => {
    const { run, destination, journey } = await fixture("c".repeat(40))
    await journey("hub-local-sign-in", "passed")
    await mkdir(destination)

    await expect(stageFlowEvidence(run, destination, head, ["hub-local-sign-in"])).rejects.toThrow()
    expect(await readdir(destination)).toEqual([])
  })
})
