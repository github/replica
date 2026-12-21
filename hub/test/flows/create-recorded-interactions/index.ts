import { readFileSync } from "node:fs"
import { setTimeout as delay } from "node:timers/promises"

import type { Frame, Locator, Page } from "playwright"

import { readCursorShape, type CursorShape } from "../read-cursor-shape"

type Overlay = Awaited<ReturnType<Page["screencast"]["showOverlay"]>>

const initialPosition = { x: 70, y: 70 }

// The SVGs use native macOS cursor sizes; scaling the vectors keeps them sharp at 1280 by 720.
const cursorScale = 1.75

// Hotspots are the click point in each SVG's own coordinates.
const hotspots: Record<CursorShape, { x: number; y: number }> = {
  default: { x: 1, y: 2 },
  pointer: { x: 4.5, y: 1 },
  text: { x: 4.5, y: 8.5 },
  grab: { x: 8, y: 8.5 },
  grabbing: { x: 7.5, y: 7 },
  "not-allowed": { x: 1, y: 2.4 },
}

const cursors = Object.fromEntries(
  Object.entries(hotspots).map(([shape, hotspot]) => {
    const source = readFileSync(new URL(`./cursors/${shape}.svg`, import.meta.url), "utf8")
    const size = /<svg[^>]*\swidth="([\d.]+)"[^>]*\sheight="([\d.]+)"/.exec(source)
    if (!size) throw new Error(`Cursor ${shape} needs width and height attributes.`)
    return [
      shape,
      {
        image: encodeURIComponent(source.trim()),
        width: Number(size[1]) * cursorScale,
        height: Number(size[2]) * cursorScale,
        hotspot: { x: hotspot.x * cursorScale, y: hotspot.y * cursorScale },
      },
    ]
  }),
) as Record<
  CursorShape,
  { image: string; width: number; height: number; hotspot: { x: number; y: number } }
>

function cursorStyle(shape: CursorShape) {
  const { image, width, height } = cursors[shape]
  return `width:${width}px;height:${height}px;background-image:url('data:image/svg+xml,${image}');background-size:100% 100%;filter:drop-shadow(0 1px 1px #0006)`
}

export function createRecordedInteractions(page: Page) {
  let position = initialPosition
  let cursor: Overlay | undefined
  let cursorShape: CursorShape = "default"
  let caption: Overlay | undefined
  let captionContent: { label: string; placement: "top" | "bottom" } | undefined
  let readyAt: number | undefined
  let disposed = false
  let overlaysHidden = false
  let navigationVersion = 0
  const ripples = new Set<Overlay>()
  const cleanupTasks = new Set<Promise<void>>()
  const navigationTasks = new Set<Promise<void>>()
  const cleanupErrors: unknown[] = []

  function track(task: Promise<void>) {
    const tracked = task.catch((error: unknown) => {
      cleanupErrors.push(error)
    })
    cleanupTasks.add(tracked)
    void tracked.finally(() => cleanupTasks.delete(tracked))
    return tracked
  }

  function escapeHtml(value: string) {
    return value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`)
  }

  async function showCursor(point: { x: number; y: number }, shape: CursorShape) {
    const { hotspot } = cursors[shape]
    return page.screencast.showOverlay(
      `<div style="position:fixed;left:${point.x - hotspot.x}px;top:${point.y - hotspot.y}px;${cursorStyle(shape)}"></div>`,
    )
  }

  async function disposeRipple(ripple: Overlay) {
    if (ripples.delete(ripple)) await ripple.dispose()
  }

  function onFrameNavigated(frame: Frame) {
    if (frame !== page.mainFrame()) return
    const version = ++navigationVersion
    const navigationTask = track(
      (async () => {
        await Promise.all([...ripples].map(disposeRipple))
        if (version !== navigationVersion) return
        const previousCursor = cursor
        cursor = undefined
        await previousCursor?.dispose()
        if (!disposed && !overlaysHidden && version === navigationVersion) {
          cursorShape = "default"
          cursor = await showCursor(position, "default")
        }
      })(),
    )
    navigationTasks.add(navigationTask)
    void navigationTask.finally(() => navigationTasks.delete(navigationTask))
  }

  async function locate(target: Locator) {
    await target.waitFor({ state: "visible" })
    await target.scrollIntoViewIfNeeded()
    const bounds = await target.boundingBox()
    if (!bounds) throw new Error("Cannot reach a target without a visible box.")
    return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
  }

  async function swapCursor(point: { x: number; y: number }, shape: CursorShape) {
    const previousCursor = cursor
    cursorShape = shape
    cursor = await showCursor(point, shape)
    position = point
    await previousCursor?.dispose()
  }

  async function animateCursor(
    from: { x: number; y: number },
    to: { x: number; y: number },
    shape: CursorShape,
    duration: number,
    onStep?: (progress: number) => Promise<void>,
  ) {
    const { hotspot } = cursors[shape]
    const previousCursor = cursor
    cursorShape = shape
    cursor = await page.screencast.showOverlay(`
        <style>
          @keyframes recorded-pointer {
            from { transform: translate(${from.x}px, ${from.y}px); }
            to { transform: translate(${to.x}px, ${to.y}px); }
          }
        </style>
        <div style="position:fixed;left:-${hotspot.x}px;top:-${hotspot.y}px;${cursorStyle(shape)};animation:recorded-pointer ${duration}ms ${onStep ? "linear" : "ease-in-out"} both"></div>`)
    await previousCursor?.dispose()
    const startedAt = Date.now()
    if (onStep) {
      const steps = 12
      for (let step = 1; step <= steps; step++) {
        await delay(Math.max(0, startedAt + (duration * step) / steps - Date.now()))
        await onStep(step / steps)
      }
    } else {
      await delay(Math.max(0, startedAt + duration + 40 - Date.now()))
    }
  }

  // Travels as an arrow, then shows the target's cursor on arrival like a browser hover.
  async function moveTo(
    next: { x: number; y: number },
    arrived: () => CursorShape | Promise<CursorShape>,
  ) {
    if (readyAt !== undefined) {
      await delay(Math.max(0, readyAt + 300 - Date.now()))
      readyAt = undefined
    }
    await animateCursor(position, next, "default", 450)
    await page.mouse.move(next.x, next.y)
    await swapCursor(next, await arrived())
  }

  async function moveToTarget(target: Locator, next: { x: number; y: number }) {
    const handle = await target.elementHandle()
    try {
      await moveTo(next, () => handle.evaluate(readCursorShape))
    } finally {
      await handle.dispose()
    }
  }

  async function showRipple(point: { x: number; y: number }) {
    const ripple = await page.screencast.showOverlay(`
        <style>
          @keyframes recorded-ripple {
            from { transform:translate(-50%,-50%) scale(.3);opacity:1; }
            to { transform:translate(-50%,-50%) scale(1);opacity:0; }
          }
        </style>
        ${[0, 50, 100].map((offset) => `<div style="position:fixed;left:${point.x}px;top:${point.y}px;width:100px;height:100px;border:4px solid #580a82;border-radius:50%;box-sizing:border-box;box-shadow:0 0 0 1px #fff9;opacity:0;animation:recorded-ripple 300ms ${offset}ms ease-out both"></div>`).join("")}`)
    ripples.add(ripple)
    return ripple
  }

  async function showCaption(label: string, placement: "top" | "bottom") {
    captionContent = { label, placement }
    if (overlaysHidden || disposed) return
    await caption?.dispose()
    caption = await page.screencast.showOverlay(
      `<div style="position:fixed;${placement}:24px;left:50%;transform:translateX(-50%);padding:10px 18px;border-radius:10px;background:#24292f;color:white;font:600 18px system-ui;box-shadow:0 3px 12px #0004;white-space:nowrap">${escapeHtml(label)}</div>`,
    )
  }

  page.on("framenavigated", onFrameNavigated)

  return {
    async pause() {
      await Promise.all([...navigationTasks])
      await page.evaluate(() => document.fonts.ready.then(() => undefined))
      readyAt = Date.now()
    },

    async step(label: string, placement: "top" | "bottom" = "bottom") {
      await showCaption(label, placement)
    },

    async hover(target: Locator) {
      const next = await locate(target)
      await moveToTarget(target, next)
    },

    async click(target: Locator) {
      const next = await locate(target)
      if (!(await target.isEnabled())) throw new Error("Cannot click a disabled target.")
      await moveToTarget(target, next)
      await delay(300)
      const ripple = await showRipple(next)
      const rippleStartedAt = Date.now()
      await delay(40)
      await page.mouse.down()
      await delay(Math.max(0, rippleStartedAt + 300 - Date.now()))
      await page.mouse.up()

      void track(delay(400).then(() => disposeRipple(ripple)))
    },

    async drag(source: Locator, destination: Locator) {
      const start = await locate(source)
      await moveTo(start, () => "grab")
      await delay(300)
      await page.mouse.down()
      await swapCursor(start, "grabbing")
      await delay(200)
      const end = await locate(destination)
      const dropTarget = await destination.elementHandle()
      try {
        await animateCursor(start, end, "grabbing", 600, async (progress) => {
          await page.mouse.move(
            start.x + (end.x - start.x) * progress,
            start.y + (end.y - start.y) * progress,
          )
        })
        await swapCursor(end, "grabbing")
        await delay(200)
        const version = navigationVersion
        await page.mouse.up()
        if (version === navigationVersion) {
          const shape = await dropTarget.evaluate(readCursorShape)
          await swapCursor(end, shape === "grabbing" ? "grab" : shape)
        }
      } finally {
        await dropTarget.dispose()
      }
    },

    async press(key: string) {
      const badge = await page.screencast.showOverlay(
        `<div style="position:fixed;bottom:84px;left:50%;transform:translateX(-50%);padding:10px 18px;border:1px solid #57606a;border-radius:10px;background:#24292f;color:white;font:600 20px system-ui;box-shadow:0 3px 12px #0004">${escapeHtml(key)}</div>`,
      )
      try {
        await delay(40)
        await page.keyboard.press(key)
        await delay(300)
      } finally {
        await badge.dispose()
      }
    },

    async withOverlaysHidden<T>(capture: () => Promise<T>) {
      if (overlaysHidden) return capture()
      await Promise.all([...cleanupTasks, ...navigationTasks])
      const restoreCursor = cursor !== undefined
      const restoreCaption = captionContent
      const visibleOverlays = [...ripples, cursor, caption].filter(
        (overlay): overlay is Overlay => overlay !== undefined,
      )
      overlaysHidden = true
      ripples.clear()
      cursor = undefined
      caption = undefined
      let captureResult: { value: T } | undefined
      let captureFailure: { error: unknown } | undefined
      try {
        await Promise.all(visibleOverlays.map((overlay) => overlay.dispose()))
        captureResult = { value: await capture() }
      } catch (error) {
        captureFailure = { error }
      }
      overlaysHidden = false
      let restoreFailure: { error: unknown } | undefined
      if (!disposed) {
        try {
          if (restoreCursor) cursor = await showCursor(position, cursorShape)
          if (restoreCaption) await showCaption(restoreCaption.label, restoreCaption.placement)
        } catch (error) {
          restoreFailure = { error }
        }
      }
      if (captureFailure && restoreFailure) {
        throw new AggregateError(
          [captureFailure.error, restoreFailure.error],
          "Could not restore recorder overlays after a hidden-overlay checkpoint.",
          { cause: captureFailure.error },
        )
      }
      if (captureFailure) throw captureFailure.error
      if (restoreFailure) throw restoreFailure.error
      if (!captureResult) throw new Error("The hidden-overlay checkpoint did not complete.")
      return captureResult.value
    },

    async dispose() {
      disposed = true
      page.off("framenavigated", onFrameNavigated)
      await Promise.all([...cleanupTasks])
      await Promise.all([...[...ripples].map(disposeRipple), cursor?.dispose(), caption?.dispose()])
      if (cleanupErrors.length) {
        throw new AggregateError(cleanupErrors, "Could not clean up recorded interaction overlays.")
      }
    },
  }
}
