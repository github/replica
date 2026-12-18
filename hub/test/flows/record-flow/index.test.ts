import { readFileSync } from "node:fs"
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, expect, it, onTestFinished, vi } from "vitest"

import { stageFlowEvidence } from "../../../script/stage-flow-evidence"
import { recordFlow } from "./index"

function cursorImage(shape: string) {
  const file = new URL(`../create-recorded-interactions/cursors/${shape}.svg`, import.meta.url)
  return encodeURIComponent(readFileSync(file, "utf8").trim())
}

function cursorSize(shape: string) {
  const file = new URL(`../create-recorded-interactions/cursors/${shape}.svg`, import.meta.url)
  const source = readFileSync(file, "utf8")
  const size = /<svg[^>]*\swidth="([\d.]+)"[^>]*\sheight="([\d.]+)"/.exec(source)
  if (!size) throw new Error(`Cursor ${shape} needs width and height attributes.`)
  return { width: Number(size[1]) * 1.75, height: Number(size[2]) * 1.75 }
}

const convert = vi.hoisted(() => vi.fn<(source: string, destination: string) => Promise<number>>())
const interactionEvents = vi.hoisted(
  () =>
    [] as Array<{
      type: string
      at: number
      x?: number
      y?: number
      key?: string
      url?: string
      id?: number
      content?: string
    }>,
)
vi.mock("../../../script/convert-flow-video", () => ({ convertFlowVideo: convert }))
vi.mock("../../with-local-hub", () => ({
  withLocalHub: (run: (hub: { url: string }) => Promise<void>) =>
    run({ url: "http://localhost:1234" }),
}))
vi.mock("playwright", () => ({
  chromium: {
    launch: () =>
      Promise.resolve({
        close: () => Promise.resolve(),
        async newContext({ recordVideo }: { recordVideo: { dir: string } }) {
          const source = join(recordVideo.dir, "native.webm")
          await writeFile(source, "native recording")
          return {
            grantPermissions: () => Promise.resolve(),
            close: () => Promise.resolve(),
            tracing: {
              start: () => Promise.resolve(),
              stop: ({ path }: { path: string }) => writeFile(path, "trace"),
            },
            newPage: () => {
              function record(
                type: string,
                details: Omit<(typeof interactionEvents)[number], "type" | "at"> = {},
              ) {
                interactionEvents.push({ type, at: Date.now(), ...details })
              }
              const frame = {}
              const frameNavigatedListeners = new Set<(navigatedFrame: object) => void>()
              let overlayId = 0
              function navigate(url: string) {
                record("navigation", { url, id: overlayId })
                for (const listener of frameNavigatedListeners) listener(frame)
                return Promise.resolve()
              }
              const locator = {
                waitFor: () => Promise.resolve(),
                scrollIntoViewIfNeeded: () => Promise.resolve(),
                isEnabled: () => Promise.resolve(true),
                boundingBox: () => Promise.resolve({ x: 200, y: 300, width: 100, height: 40 }),
                evaluate: () => Promise.resolve("pointer"),
              }
              return Promise.resolve({
                setDefaultTimeout() {},
                isClosed: () => false,
                evaluate: () => Promise.resolve(),
                screenshot: ({ path }: { path: string }) => writeFile(path, "image"),
                video: () => ({ path: () => Promise.resolve(source) }),
                goto: navigate,
                getByRole: (role: string, options?: { name?: string }) => ({
                  ...locator,
                  evaluate: () =>
                    Promise.resolve(
                      role === "textbox"
                        ? "text"
                        : options?.name === "Unavailable"
                          ? "not-allowed"
                          : "pointer",
                    ),
                }),
                waitForLoadState: () => Promise.resolve(),
                waitForTimeout: (milliseconds: number) =>
                  new Promise((resolve) => setTimeout(resolve, milliseconds)),
                mainFrame: () => frame,
                on: (event: string, listener: (navigatedFrame: object) => void) => {
                  if (event === "framenavigated") frameNavigatedListeners.add(listener)
                },
                off: (event: string, listener: (navigatedFrame: object) => void) => {
                  if (event === "framenavigated") frameNavigatedListeners.delete(listener)
                },
                screencast: {
                  showOverlay: (content: string) => {
                    const id = ++overlayId
                    record("overlay-created", { id, content })
                    return Promise.resolve({
                      dispose: () => {
                        record("overlay-disposed", { id })
                        return Promise.resolve()
                      },
                    })
                  },
                },
                mouse: {
                  move: (x: number, y: number) => {
                    record("mouse-move", { x, y })
                    return Promise.resolve()
                  },
                  down: () => {
                    record("mouse-down")
                    return Promise.resolve()
                  },
                  up: () => {
                    record("mouse-up")
                    return navigate("http://localhost:1234/saved")
                  },
                },
                keyboard: {
                  press: (key: string) => {
                    record("key-press", { key })
                    return Promise.resolve()
                  },
                },
              })
            },
          }
        },
      }),
  },
}))

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "replica-flow-retention-"))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const evidence = join(root, "evidence")
  await mkdir(evidence)
  await writeFile(join(root, "unrelated.txt"), "keep")
  vi.stubEnv("REPLICA_FLOW_OUTPUT", evidence)
  interactionEvents.length = 0
  convert.mockImplementation(async (_source, destination) => {
    await writeFile(destination, "converted video")
    return 2
  })
  return { root, evidence }
}

describe("recordFlow()", () => {
  it("uses the interaction API and waits for the drawn cursor before clicking", async () => {
    const { evidence } = await fixture()
    await recordFlow(
      { id: "interact", title: "Interact" },
      async ({ page, url, pause, step, press, click, checkpoint }) => {
        await step("Save the draft")
        await page.goto(`${url}/draft`)
        await pause()
        interactionEvents.push({ type: "page-ready", at: Date.now() })
        await click(page.getByRole("button", { name: "Save" }))
        interactionEvents.push({ type: "click-resolved", at: Date.now() })
        const actionNavigation = interactionEvents
          .filter((item) => item.type === "navigation")
          .at(-1)
        await page.waitForTimeout(0)
        const rippleDisposal = interactionEvents.find(
          (item) => item.type === "overlay-disposed" && item.id === actionNavigation?.id,
        )
        expect(rippleDisposal).toBeDefined()
        await press("Enter")
        await checkpoint("saved", "Draft saved")
      },
    )

    function event(type: string) {
      const found = interactionEvents.find((item) => item.type === type)
      expect(found, `expected ${type} event`).toBeDefined()
      return found!
    }
    const readyAt = event("page-ready").at
    const move = event("mouse-move")
    const down = event("mouse-down")
    const up = event("mouse-up")
    const clickResolved = event("click-resolved")
    const keyPress = event("key-press")
    const navigationEvents = interactionEvents.filter((item) => item.type === "navigation")
    const actionNavigation = navigationEvents.at(-1)!
    expect(navigationEvents).toHaveLength(2)
    const cursorAnimation = interactionEvents.find(
      (item) =>
        item.type === "overlay-created" &&
        item.content?.includes("recorded-pointer") &&
        item.at >= readyAt &&
        item.at < move.at,
    )
    const ripple = interactionEvents
      .filter((item) => item.type === "overlay-created" && item.at < down.at)
      .at(-1)
    expect(cursorAnimation).toBeDefined()
    expect(ripple).toBeDefined()
    const arrivalCursor = interactionEvents.find(
      (item) => item.type === "overlay-created" && item.at >= move.at,
    )
    expect(cursorAnimation!.content).toContain(cursorImage("default"))
    expect(arrivalCursor?.content).toContain(cursorImage("pointer"))
    expect(
      interactionEvents.find(
        (item) => item.type === "overlay-disposed" && item.id === cursorAnimation!.id,
      )?.at,
    ).toBeLessThan(down.at)

    expect(move.at - readyAt).toBeGreaterThanOrEqual(700)
    expect(move.at - readyAt).toBeLessThan(1500)
    expect(move.at - cursorAnimation!.at).toBeGreaterThanOrEqual(400)
    expect(move.at - cursorAnimation!.at).toBeLessThan(1000)
    expect(move.x).toBeGreaterThanOrEqual(200)
    expect(move.x).toBeLessThanOrEqual(300)
    expect(move.y).toBeGreaterThanOrEqual(300)
    expect(move.y).toBeLessThanOrEqual(340)
    expect(interactionEvents.filter((item) => item.type === "mouse-move")).toHaveLength(1)
    expect(down.at - move.at).toBeGreaterThanOrEqual(250)
    expect(down.at - ripple!.at).toBeGreaterThanOrEqual(0)
    expect(down.at - ripple!.at).toBeLessThan(200)
    expect(up.at - ripple!.at).toBeGreaterThanOrEqual(250)
    expect(up.at - ripple!.at).toBeLessThan(600)
    expect(actionNavigation.at).toBe(up.at)
    expect(clickResolved.at - up.at).toBeLessThan(200)
    expect(keyPress.at).toBeGreaterThanOrEqual(clickResolved.at)
    expect(keyPress.key).toBe("Enter")
    expect(
      interactionEvents.some(
        (item) => item.type === "overlay-created" && item.content?.includes("Save the draft"),
      ),
    ).toBe(true)

    const directory = join(evidence, "interact")
    expect(await readFile(join(directory, "journey.json"), "utf8")).toContain('"status": "passed"')
  })

  it("drags with the open hand, then moves the closed hand while the mouse is held", async () => {
    await fixture()
    await recordFlow({ id: "drag", title: "Drag" }, async ({ page, url, drag, checkpoint }) => {
      await page.goto(url)
      const card = page.getByRole("button", { name: "Card" })
      await drag(card, card)
      await checkpoint("dropped", "Card dropped")
    })

    const down = interactionEvents.find((item) => item.type === "mouse-down")!
    const up = interactionEvents.find((item) => item.type === "mouse-up")!
    function cursorAt(shape: string) {
      return interactionEvents
        .filter(
          (item) => item.type === "overlay-created" && item.content?.includes(cursorImage(shape)),
        )
        .map((item) => item.at)
    }
    expect(cursorAt("grab").some((at) => at <= down.at)).toBe(true)
    expect(cursorAt("grabbing").some((at) => at >= down.at && at <= up.at)).toBe(true)
    const heldMoves = interactionEvents.filter(
      (item) => item.type === "mouse-move" && item.at >= down.at && item.at <= up.at,
    )
    expect(heldMoves.length).toBeGreaterThan(1)
  })

  it("shows text and unavailable cursors on hover at 1.75 times their SVG size", async () => {
    await fixture()
    await recordFlow({ id: "hover", title: "Hover" }, async ({ page, url, hover, checkpoint }) => {
      await page.goto(url)
      await hover(page.getByRole("textbox"))
      await hover(page.getByRole("button", { name: "Unavailable" }))
      await checkpoint("hovered", "Cursor shapes shown")
    })

    for (const shape of ["text", "not-allowed"]) {
      const overlay = interactionEvents.find(
        (item) => item.type === "overlay-created" && item.content?.includes(cursorImage(shape)),
      )
      expect(overlay, `expected the ${shape} cursor overlay`).toBeDefined()
      const { width, height } = cursorSize(shape)
      expect(overlay!.content).toContain(`width:${width}px;height:${height}px`)
    }
  })

  it("keeps a failed journey's trace, screenshot and video without hiding its assertion failure", async () => {
    const { root, evidence } = await fixture()
    await expect(
      recordFlow({ id: "reply", title: "Reply" }, async ({ checkpoint }) => {
        await checkpoint("before-submit", "Draft before submission")
        throw new Error("Saved reply was missing after reload.")
      }),
    ).rejects.toThrow("Flow reply failed")
    const directory = join(evidence, "reply")
    expect(await readFile(join(directory, "journey.json"), "utf8")).toContain('"status": "failed"')
    expect(await readFile(join(directory, "diagnostics/failure.txt"), "utf8")).toContain(
      "Saved reply was missing",
    )
    await Promise.all(
      ["diagnostics/trace.zip", "diagnostics/failure.png", "media/flow.mp4"].map((file) =>
        access(join(directory, file)),
      ),
    )
    expect(await readFile(join(root, "unrelated.txt"), "utf8")).toBe("keep")
  })

  it("stages a safe failure reason when the target cannot start", async () => {
    const { root, evidence } = await fixture()
    const id = "unavailable-target"
    const rawFailure = "Target startup failed with a local-only debug detail."
    const run = vi.fn()
    await expect(
      recordFlow({ id, title: "Unavailable target" }, run, () => {
        throw new Error(rawFailure)
      }),
    ).rejects.toThrow(`Flow ${id} failed`)
    expect(run).not.toHaveBeenCalled()

    const directory = join(evidence, id)
    const manifestText = await readFile(join(directory, "journey.json"), "utf8")
    const manifest: unknown = JSON.parse(manifestText)
    expect(manifest).toMatchObject({ status: "failed", setupFailure: "target-startup" })
    expect(manifestText).not.toContain(rawFailure)
    expect(await readFile(join(directory, "diagnostics/failure.txt"), "utf8")).toContain(rawFailure)

    const head = "a".repeat(40)
    const revision = { commit: head, dirty: false, fingerprint: "b".repeat(64) }
    await writeFile(
      join(evidence, "run.json"),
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
    const staged = join(root, "staged")
    await expect(stageFlowEvidence(evidence, staged, head, [id])).resolves.toEqual({
      passed: [],
      failed: [id],
    })
    const stagedJourney = join(staged, "diagnostics", id)
    const stagedManifestText = await readFile(join(stagedJourney, "journey.json"), "utf8")
    expect(JSON.parse(stagedManifestText)).toEqual(manifest)
    await expect(access(join(stagedJourney, "diagnostics/failure.txt"))).rejects.toMatchObject({
      code: "ENOENT",
    })
  })

  it("retains the native video and trace when conversion fails", async () => {
    const { evidence } = await fixture()
    convert.mockRejectedValue(new Error("Encoder unavailable"))
    await expect(
      recordFlow({ id: "create", title: "Create" }, async ({ checkpoint }) => {
        await checkpoint("copied", "Copied prompt")
      }),
    ).rejects.toThrow("Flow create failed")
    const directory = join(evidence, "create")
    expect(await readFile(join(directory, "journey.json"), "utf8")).toContain('"status": "failed"')
    await Promise.all(
      ["diagnostics/trace.zip", "diagnostics/native.webm"].map((file) =>
        access(join(directory, file)),
      ),
    )
  })

  it("keeps successful review media but removes redundant diagnostic recording files", async () => {
    const { evidence } = await fixture()
    await recordFlow({ id: "create", title: "Create" }, async ({ checkpoint }) => {
      await checkpoint("copied", "Copied prompt")
    })
    const directory = join(evidence, "create")
    expect(await readFile(join(directory, "journey.json"), "utf8")).toContain('"status": "passed"')
    await access(join(directory, "media/flow.mp4"))
    await access(join(directory, "media/copied.png"))
    await expect(access(join(directory, "diagnostics/trace.zip"))).rejects.toThrow()
    await expect(access(join(directory, "diagnostics/native.webm"))).rejects.toThrow()
  })
})
