import { mkdir, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"

import { chromium } from "playwright"
import type { BrowserContext, Page } from "playwright"
import type { z } from "zod"

import { convertFlowVideo } from "../../../script/convert-flow-video"
import { withLocalHub } from "../../with-local-hub"
import { createRecordedInteractions } from "../create-recorded-interactions"
import { flowJourneySchema } from "../schemas"

type RecordedInteractionHelpers = Pick<
  ReturnType<typeof createRecordedInteractions>,
  "pause" | "step" | "hover" | "click" | "drag" | "press"
>

type FlowEnvironment = (
  use: (target: { url: string; artifactDirectory: string }) => Promise<void>,
) => Promise<void>

type CheckpointOptions = { includeOverlays?: boolean }

/** Records a disposable local target, by default Hub; never attaches to a user's browser. */
export async function recordFlow(
  identity: { id: string; title: string },
  run: (
    flow: {
      page: Page
      context: BrowserContext
      url: string
      artifactDirectory: string
      checkpoint: (name: string, label: string, options?: CheckpointOptions) => Promise<void>
    } & RecordedInteractionHelpers,
  ) => Promise<void>,
  environment: FlowEnvironment = withLocalHub,
) {
  const output = process.env.REPLICA_FLOW_OUTPUT
  if (!output)
    throw new Error("Run flows with npm run test:flows so evidence has a unique directory.")
  const journey: z.infer<typeof flowJourneySchema> = flowJourneySchema.parse({
    ...identity,
    status: "running",
    viewport: { width: 1280, height: 720 },
    theme: "light",
    screenshots: [],
  })
  const directory = join(output, journey.id)
  const media = join(directory, "media")
  const diagnostics = join(directory, "diagnostics")
  await mkdir(directory)
  await Promise.all([mkdir(media), mkdir(diagnostics)])
  const manifest = join(directory, "journey.json")
  await writeFile(manifest, JSON.stringify(journey, null, 2))
  const errors: unknown[] = []
  let setupPhase: typeof journey.setupFailure = "target-startup"
  try {
    await environment(async ({ url, artifactDirectory }) => {
      setupPhase = "browser-launch"
      const browser = await chromium.launch()
      setupPhase = "browser-setup"
      try {
        const context = await browser.newContext({
          viewport: journey.viewport,
          colorScheme: journey.theme,
          recordVideo: {
            dir: diagnostics,
            size: journey.viewport,
            showActions: {
              duration: 0,
              cursor: "none",
              style: { point: "display:none", highlight: "display:none", title: "display:none" },
            },
          },
        })
        let page: Page | undefined
        let disposeInteractions: (() => Promise<void>) | undefined
        try {
          await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: url })
          await context.tracing.start({ screenshots: true, snapshots: true })
          page = await context.newPage()
          page.setDefaultTimeout(10_000)
          setupPhase = undefined
          const recordedPage = page
          const interactions = createRecordedInteractions(page)
          disposeInteractions = () => interactions.dispose()
          let checkpointInProgress = false
          await run({
            page,
            context,
            url,
            artifactDirectory,
            pause: () => interactions.pause(),
            step: (label, placement) => interactions.step(label, placement),
            hover: (target) => interactions.hover(target),
            click: (target) => interactions.click(target),
            drag: (source, destination) => interactions.drag(source, destination),
            press: (key) => interactions.press(key),
            async checkpoint(name, label, options = {}) {
              if (checkpointInProgress) {
                throw new Error(
                  "Wait for the previous checkpoint to finish before starting another.",
                )
              }
              checkpointInProgress = true
              try {
                if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
                  throw new Error("Checkpoint names must be lowercase words separated by hyphens.")
                }
                const file = `media/${name}.png`
                if (journey.screenshots.some((screenshot) => screenshot.file === file)) {
                  throw new Error(`Duplicate checkpoint: ${name}.`)
                }
                await recordedPage.evaluate(async () => {
                  await document.fonts.ready
                  const animations = document
                    .getAnimations()
                    .filter(
                      (animation) =>
                        animation.playState === "running" &&
                        Number.isFinite(animation.effect?.getTiming().iterations),
                    )
                  await Promise.all(
                    animations.map((animation) => animation.finished.catch(() => undefined)),
                  )
                })
                async function capture() {
                  await recordedPage.screenshot({ path: join(directory, file) })
                }

                if (options.includeOverlays === false) {
                  await interactions.withOverlaysHidden(capture)
                } else {
                  await capture()
                }
                journey.screenshots.push({ file, label })
                // Keep verified checkpoints visible in the recording, not as a readiness wait.
                await delay(750)
              } finally {
                checkpointInProgress = false
              }
            },
          })
          if (journey.screenshots.length === 0) throw new Error("A flow must capture its outcome.")
        } catch (error) {
          errors.push(error)
          if (page && !page.isClosed()) {
            try {
              await page.screenshot({ path: join(diagnostics, "failure.png") })
            } catch (captureError) {
              errors.push(captureError)
            }
          }
        } finally {
          // Remove video-only overlays before the recording context is finalized.
          try {
            await disposeInteractions?.()
          } catch (overlayError) {
            errors.push(overlayError)
          }
          try {
            await context.tracing.stop({ path: join(diagnostics, "trace.zip") })
          } catch (traceError) {
            errors.push(traceError)
          }
          try {
            await context.close()
            const video = page?.video()
            if (video) {
              const source = await video.path()
              journey.duration = await convertFlowVideo(source, join(media, "flow.mp4"))
              journey.video = "media/flow.mp4"
              if (!errors.length) {
                await rm(source)
              }
            } else {
              errors.push(new Error("The browser did not produce a flow video."))
            }
          } catch (videoError) {
            errors.push(videoError)
          }
        }
      } finally {
        await browser.close()
      }
    })
  } catch (error) {
    errors.push(error)
  }
  journey.status = errors.length ? "failed" : "passed"
  if (errors.length && setupPhase) journey.setupFailure = setupPhase
  if (!errors.length) await rm(join(diagnostics, "trace.zip"))
  await writeFile(manifest, JSON.stringify(journey, null, 2))
  if (errors.length) {
    await writeFile(
      join(diagnostics, "failure.txt"),
      errors.map((error) => (error instanceof Error ? error.stack : String(error))).join("\n\n"),
    )
    throw new AggregateError(errors, `Flow ${journey.id} failed; evidence: ${directory}`)
  }
}
