import { setTimeout as delay } from "node:timers/promises"

import type { Frame, Locator, Page } from "playwright"

type Overlay = Awaited<ReturnType<Page["screencast"]["showOverlay"]>>

const initialPosition = { x: 70, y: 70 }
const cursorSvg = encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="36" height="44" viewBox="0 0 36 44">' +
    '<path d="M2 2 L2 33 L10 25 L17 40 L24 37 L17 22 L30 22 Z" fill="#171717" stroke="white" stroke-width="2" stroke-linejoin="round"/>' +
    "</svg>",
)

export function createRecordedInteractions(page: Page) {
  let position = initialPosition
  let cursor: Overlay | undefined
  let caption: Overlay | undefined
  let readyAt: number | undefined
  let disposed = false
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

  async function showCursor(point: { x: number; y: number }) {
    return page.screencast.showOverlay(
      `<div style="position:fixed;left:${point.x - 1.5}px;top:${point.y - 1.5}px;width:27px;height:33px;background-image:url('data:image/svg+xml,${cursorSvg}');background-size:100% 100%;filter:drop-shadow(0 1px 1px #0006)"></div>`,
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
        if (!disposed && version === navigationVersion) cursor = await showCursor(position)
      })(),
    )
    navigationTasks.add(navigationTask)
    void navigationTask.finally(() => navigationTasks.delete(navigationTask))
  }

  page.on("framenavigated", onFrameNavigated)

  return {
    async pause() {
      await Promise.all([...navigationTasks])
      await page.evaluate(() => document.fonts.ready.then(() => undefined))
      readyAt = Date.now()
    },

    async step(label: string) {
      await caption?.dispose()
      caption = await page.screencast.showOverlay(
        `<div style="position:fixed;bottom:24px;left:50%;transform:translateX(-50%);padding:10px 18px;border-radius:10px;background:#24292f;color:white;font:600 18px system-ui;box-shadow:0 3px 12px #0004;white-space:nowrap">${escapeHtml(label)}</div>`,
      )
    },

    async click(target: Locator) {
      await target.waitFor({ state: "visible" })
      await target.scrollIntoViewIfNeeded()
      if (!(await target.isEnabled())) throw new Error("Cannot click a disabled target.")
      const bounds = await target.boundingBox()
      if (!bounds) throw new Error("Cannot click a target without a visible box.")
      const next = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }

      if (readyAt !== undefined) {
        await delay(Math.max(0, readyAt + 300 - Date.now()))
        readyAt = undefined
      }

      const previousCursor = cursor
      cursor = await page.screencast.showOverlay(`
        <style>
          @keyframes recorded-pointer {
            from { transform: translate(${position.x}px, ${position.y}px); }
            to { transform: translate(${next.x}px, ${next.y}px); }
          }
        </style>
        <div style="position:fixed;left:-1.5px;top:-1.5px;width:27px;height:33px;background-image:url('data:image/svg+xml,${cursorSvg}');background-size:100% 100%;filter:drop-shadow(0 1px 1px #0006);animation:recorded-pointer 450ms ease-in-out both"></div>`)
      await previousCursor?.dispose()
      const movementStartedAt = Date.now()
      await delay(Math.max(0, movementStartedAt + 490 - Date.now()))
      await page.mouse.move(next.x, next.y)

      const restingCursor = await showCursor(next)
      await delay(300)
      const ripple = await page.screencast.showOverlay(`
        <style>
          @keyframes recorded-ripple {
            from { transform:translate(-50%,-50%) scale(.3);opacity:1; }
            to { transform:translate(-50%,-50%) scale(1);opacity:0; }
          }
        </style>
        ${[0, 50, 100].map((offset) => `<div style="position:fixed;left:${next.x}px;top:${next.y}px;width:100px;height:100px;border:4px solid #a855f7;border-radius:50%;box-sizing:border-box;box-shadow:0 0 0 1px #fff9;opacity:0;animation:recorded-ripple 300ms ${offset}ms ease-out both"></div>`).join("")}`)
      ripples.add(ripple)

      const rippleStartedAt = Date.now()
      await delay(40)
      await page.mouse.down()
      await delay(Math.max(0, rippleStartedAt + 300 - Date.now()))
      const movingCursor = cursor
      cursor = restingCursor
      position = next
      await movingCursor?.dispose()
      await page.mouse.up()

      void track(delay(400).then(() => disposeRipple(ripple)))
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
