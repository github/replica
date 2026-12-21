import { readFileSync } from "node:fs"
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, expect, it, onTestFinished, vi } from "vitest"

import { stageFlowEvidence } from "../../../script/stage-flow-evidence"
import { deferred } from "../../ws/deferred"
import { recordFlow } from "./index"

function cursorImage(shape: string) {
  const file = new URL(`../create-recorded-interactions/cursors/${shape}.svg`, import.meta.url)
  return encodeURIComponent(readFileSync(file, "utf8").trim())
}

const convert = vi.hoisted(() => vi.fn<(source: string, destination: string) => Promise<number>>())
const evaluate = vi.hoisted(() =>
  vi.fn<(run: () => unknown) => Promise<unknown>>(() => Promise.resolve()),
)
const dropBounds = { x: 600, y: 460, width: 100, height: 40 }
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
      path?: string
      overlays?: number[]
    }>,
)
const activeOverlayIds = vi.hoisted(() => new Set<number>())
const screenshotFailures = vi.hoisted(() => new Set<string>())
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
              let pointer = { x: 0, y: 0 }
              let destinationAttached = true
              let overlayId = 0
              function pointsInside(bounds: typeof dropBounds) {
                return (
                  pointer.x >= bounds.x &&
                  pointer.x <= bounds.x + bounds.width &&
                  pointer.y >= bounds.y &&
                  pointer.y <= bounds.y + bounds.height
                )
              }
              function navigate(url: string) {
                record("navigation", { url, id: overlayId })
                for (const listener of frameNavigatedListeners) listener(frame)
                return Promise.resolve()
              }
              return Promise.resolve({
                setDefaultTimeout() {},
                isClosed: () => false,
                evaluate,
                screenshot: async ({ path }: { path: string }) => {
                  record("screenshot", { path, overlays: [...activeOverlayIds] })
                  if (screenshotFailures.has(path)) throw new Error("Checkpoint screenshot failed.")
                  await writeFile(path, "image")
                },
                video: () => ({ path: () => Promise.resolve(source) }),
                goto: navigate,
                getByRole: (role: string, options?: { name?: string }) => {
                  const name = options?.name
                  const isDestination = name === "Drop zone"
                  const bounds = isDestination
                    ? dropBounds
                    : { x: 200, y: 300, width: 100, height: 40 }
                  function waitForAttached() {
                    if (isDestination && !destinationAttached)
                      return Promise.reject(new Error("Drop zone is no longer in the DOM."))
                    if (name === "Save" && pointsInside(bounds))
                      return Promise.reject(
                        new Error("The button is named Save draft after pointer entry."),
                      )
                    return Promise.resolve()
                  }
                  function readShape() {
                    if (name === "Unavailable") return "not-allowed"
                    if (!pointsInside(bounds)) return "default"
                    return role === "textbox" ? "text" : "pointer"
                  }
                  return {
                    waitFor: waitForAttached,
                    scrollIntoViewIfNeeded: () => Promise.resolve(),
                    isEnabled: () => Promise.resolve(true),
                    boundingBox: () => Promise.resolve(bounds),
                    evaluate: () => waitForAttached().then(readShape),
                    elementHandle: () =>
                      waitForAttached().then(() => ({
                        evaluate: () =>
                          Promise.resolve(
                            isDestination && !destinationAttached ? "default" : readShape(),
                          ),
                        dispose: () => Promise.resolve(),
                      })),
                  }
                },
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
                    activeOverlayIds.add(id)
                    record("overlay-created", { id, content })
                    return Promise.resolve({
                      dispose: () => {
                        activeOverlayIds.delete(id)
                        record("overlay-disposed", { id })
                        return Promise.resolve()
                      },
                    })
                  },
                },
                mouse: {
                  move: (x: number, y: number) => {
                    pointer = { x, y }
                    record("mouse-move", { x, y })
                    return Promise.resolve()
                  },
                  down: () => {
                    record("mouse-down")
                    return Promise.resolve()
                  },
                  up: () => {
                    record("mouse-up")
                    if (pointsInside(dropBounds)) {
                      destinationAttached = false
                      return Promise.resolve()
                    }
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
  activeOverlayIds.clear()
  screenshotFailures.clear()
  evaluate.mockReset()
  convert.mockImplementation(async (_source, destination) => {
    await writeFile(destination, "converted video")
    return 2
  })
  return { root, evidence }
}

describe("recordFlow()", () => {
  it("captures a checkpoint without waiting for an unfinished page animation", async () => {
    const { evidence } = await fixture()
    const animationAwaited = deferred<"waiting">()
    const animationFinished = deferred<void>()
    vi.stubGlobal("document", {
      fonts: { ready: Promise.resolve() },
      getAnimations: () => [
        {
          playState: "running",
          effect: { getTiming: () => ({ iterations: 1 }) },
          get finished() {
            animationAwaited.resolve("waiting")
            return animationFinished.promise
          },
        },
      ],
    })
    onTestFinished(() => {
      vi.unstubAllGlobals()
    })
    evaluate.mockImplementationOnce((run) => Promise.resolve().then(run))
    const recording = recordFlow(
      { id: "checkpoint", title: "Checkpoint" },
      async ({ checkpoint }) => {
        await checkpoint("confirmation", "Confirmation is visible")
      },
    )
    try {
      await expect(
        Promise.race([recording.then(() => "recorded"), animationAwaited.promise]),
        "The checkpoint must not wait for a page animation to finish",
      ).resolves.toBe("recorded")
    } finally {
      animationFinished.resolve()
      await recording
    }
    await expect(
      readFile(join(evidence, "checkpoint/media/confirmation.png"), "utf8"),
    ).resolves.toBe("image")
  })

  it("shows the cursor and clicks even if pointer entry renames the button", async () => {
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
    const arrivalCursor = interactionEvents
      .slice(interactionEvents.indexOf(move) + 1)
      .find((item) => item.type === "overlay-created")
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

  it("drags with a held mouse to a destination that disappears on release", async () => {
    await fixture()
    await recordFlow({ id: "drag", title: "Drag" }, async ({ page, url, drag, checkpoint }) => {
      await page.goto(url)
      await drag(
        page.getByRole("button", { name: "Card" }),
        page.getByRole("button", { name: "Drop zone" }),
      )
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
    const heldMoves = interactionEvents
      .slice(interactionEvents.indexOf(down) + 1, interactionEvents.indexOf(up))
      .filter((item) => item.type === "mouse-move")
    expect(heldMoves.length).toBeGreaterThan(1)
    expect(heldMoves.at(-1)).toMatchObject({
      x: dropBounds.x + dropBounds.width / 2,
      y: dropBounds.y + dropBounds.height / 2,
    })
    const releasedCursor = interactionEvents
      .slice(interactionEvents.indexOf(up) + 1)
      .find((item) => item.type === "overlay-created")
    expect(releasedCursor?.content).toContain(cursorImage("default"))
  })

  it("shows the textbox cursor after entering it and the unavailable cursor for a disabled control", async () => {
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
    }
  })

  it("can hide recorder overlays for a checkpoint and restores them for later video", async () => {
    await fixture()
    await recordFlow(
      { id: "clean-checkpoint", title: "Capture clean product UI" },
      async ({ page, url, step, checkpoint }) => {
        await page.goto(url)
        await step("Open the options", "top")
        await checkpoint("clean-ui", "Options without recorder overlays", {
          includeOverlays: false,
        })
        await checkpoint("video-ui", "Options with recorder overlays")
      },
    )

    const screenshots = interactionEvents.filter((item) => item.type === "screenshot")
    expect(screenshots[0]?.path).toContain("media/clean-ui.png")
    expect(screenshots[0]?.overlays).toEqual([])
    expect(screenshots[1]?.path).toContain("media/video-ui.png")
    expect(screenshots[1]?.overlays?.length).toBeGreaterThan(0)
    const restoredCaption = interactionEvents.find(
      (item) =>
        item.type === "overlay-created" &&
        screenshots[1]?.overlays?.includes(item.id ?? -1) &&
        item.content?.includes("Open the options"),
    )
    expect(restoredCaption?.content).toContain("top:24px")
  })

  it("rejects a checkpoint that starts before the previous one finishes", async () => {
    await fixture()
    await recordFlow(
      { id: "overlapping-checkpoints", title: "Capture overlapping checkpoints" },
      async ({ page, url, step, checkpoint }) => {
        await page.goto(url)
        await step("Open the options")
        const clean = checkpoint("clean-ui", "Options without recorder overlays", {
          includeOverlays: false,
        })
        await expect(checkpoint("video-ui", "Options with recorder overlays")).rejects.toThrow(
          "Wait for the previous checkpoint to finish before starting another.",
        )
        await clean
      },
    )

    const screenshots = interactionEvents.filter((item) => item.type === "screenshot")
    expect(screenshots.map((item) => item.path?.split("/").pop())).toEqual(["clean-ui.png"])
    expect(screenshots[0]?.overlays).toEqual([])
  })

  it("restores recorder overlays when a clean checkpoint screenshot fails", async () => {
    const { evidence } = await fixture()
    await recordFlow(
      { id: "failed-clean-checkpoint", title: "Capture a failing clean screenshot" },
      async ({ page, url, step, checkpoint }) => {
        await page.goto(url)
        await step("Open the options")
        screenshotFailures.add(join(evidence, "failed-clean-checkpoint", "media", "clean.png"))
        await checkpoint("clean", "Options without recorder overlays", {
          includeOverlays: false,
        })
      },
    ).then(
      () => {
        throw new Error("Expected the checkpoint screenshot to fail.")
      },
      (error: unknown) => {
        expect(error).toBeInstanceOf(AggregateError)
      },
    )

    const failureScreenshot = interactionEvents.find(
      (item) => item.type === "screenshot" && item.path?.endsWith("diagnostics/failure.png"),
    )
    expect(failureScreenshot?.overlays?.length).toBeGreaterThan(0)
    expect(
      interactionEvents.find(
        (item) => item.type === "screenshot" && item.path?.endsWith("media/clean.png"),
      )?.overlays,
    ).toEqual([])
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
