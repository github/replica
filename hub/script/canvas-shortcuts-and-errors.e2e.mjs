import { describe, expect, it } from "vitest"

import { octocatRootComment } from "@/storybook/fixtures/review/comments"
import { copy } from "@utils/prototype-canvas/en"
import { importedPrototype, publicationHub } from "@utils/resolve-prototype-publication/fixtures"
import { reviewCommentsCopy } from "@utils/review-comment/en"

import { withCanvasBrowser } from "./canvas-browser-harness/index.mjs"

const name = "Shortcut review"
const rateLimitDetail = "Try again in a minute."
const hubStatus = { ...publicationHub, state: "connected", prototype: importedPrototype }
const prototypeHtml = `<!doctype html>
<html>
  <head><title>Projects</title></head>
  <body>
    <p id="intro">Projects you own</p>
    <button id="save">Save</button>
    <label>Project name <input id="project-name"></label>
    <label>Notes <textarea id="project-notes"></textarea></label>
    <button id="rename" onclick="document.getElementById('rename-dialog').showModal()">Rename</button>
    <dialog id="rename-dialog" aria-label="Rename project">
      <button onclick="this.closest('dialog').close()">Close</button>
    </dialog>
    <button id="more" onclick="toggleMenu()">More</button>
    <script>
      window.addEventListener("message", ({ source, data }) => {
        if (source !== window.parent || data?.type !== "replica:canvas:request-ready") return
        for (const key of ["commentShortcut", "selectionShortcut"])
          if (typeof data[key] === "boolean") document.documentElement.dataset[key] = String(data[key])
        if (data.commentShortcut === true)
          document.documentElement.dataset.commentShortcutNonce = data.nonce
      })
      function toggleMenu() {
        const current = document.getElementById("project-menu")
        if (current) return current.remove()
        const menu = document.createElement("div")
        menu.id = "project-menu"
        menu.setAttribute("role", "menu")
        menu.innerHTML = '<button role="menuitem">Archive</button>'
        document.body.append(menu)
        menu.querySelector("button").focus()
      }
    </script>
  </body>
</html>`

/**
 * Opens the packaged Canvas against a fake Hub. Tests flip `hub` flags to force
 * comment loading and saving failures.
 */
async function withReviewCanvas(label, run, initialHub = {}) {
  await withCanvasBrowser(
    { label, name, prototypeHtml },
    async ({ canvas, openPage, setPhase }) => {
      const hub = {
        commentsFail: false,
        saveFail: false,
        rateLimited: false,
        ...initialHub,
      }
      const page = await openPage()
      await page.route("**/api/**", async (route) => {
        const request = route.request()
        const pathname = new URL(request.url()).pathname
        if (!pathname.startsWith("/api/hub/")) return route.continue()
        if (
          ["status", "open", "activity", "discovery"].some((end) => pathname === `/api/hub/${end}`)
        )
          return route.fulfill({ json: hubStatus })
        if (pathname === "/api/hub/comments" && request.method() === "GET")
          return hub.commentsFail
            ? route.fulfill({ status: 503, json: { error: "Hub is unavailable." } })
            : route.fulfill({
                json: { comments: [octocatRootComment], hasMore: false, nextCursor: null },
              })
        // Opening a conversation marks it as read; only saves should fail.
        if (pathname.startsWith("/api/hub/comments/") && pathname.endsWith("/read"))
          return route.fulfill({ json: {} })
        if (pathname.startsWith("/api/hub/comments") && hub.saveFail)
          return route.fulfill({ status: 503, json: { error: "Hub could not save this comment." } })
        if (pathname.startsWith("/api/hub/comments") && hub.rateLimited)
          return route.fulfill({ status: 429, json: { error: rateLimitDetail } })
        return route.fulfill({ status: 404, json: { error: "Not found." } })
      })
      await page.goto(canvas.url)
      const frame = page.locator(`iframe[title="${copy.prototypeFrameTitle(name)}"]`)
      const preview = page.frameLocator(`iframe[title="${copy.prototypeFrameTitle(name)}"]`)
      const ui = {
        comments: page.getByRole("button", { name: /^Comments, \d/ }),
        sidebar: page.getByRole("complementary", { name: reviewCommentsCopy.heading }),
        addComment: page.getByRole("button", { name: reviewCommentsCopy.commentMenuLabel }),
        cancelComment: page
          .getByRole("group", { name: reviewCommentsCopy.heading, exact: true })
          .getByRole("button", { name: reviewCommentsCopy.cancelSelectionLabel }),
        pick: page
          .getByRole("group", { name: "Pick & polish", exact: true })
          .getByRole("button", { name: /^(Pick & polish|Cancel selection)$/ }),
        optionsButton: page.getByRole("button", { name: copy.controls, exact: true }),
        options: page.getByRole("complementary", { name: copy.controls, exact: true }),
        move: page.getByRole("button", { name: copy.controlsMove, exact: true }),
        conversation: page.getByRole("dialog", { name: reviewCommentsCopy.threadHeading }),
        notifications: page.getByRole("region", { name: copy.commentNotifications }),
        thread: page.getByRole("button", { name: new RegExp(octocatRootComment.body) }),
      }
      await ui.comments.waitFor()
      await expect.poll(() => ui.addComment.isEnabled()).toBe(true)
      await expect.poll(() => ui.pick.isEnabled()).toBe(true)

      async function state() {
        return {
          sidebar: await ui.comments.getAttribute("aria-expanded"),
          commenting: await ui.cancelComment.isVisible(),
          picking: await ui.pick.getAttribute("aria-pressed"),
          options: await ui.options.isVisible(),
        }
      }
      // Shortcut forwarding is message-based; flush both event loops before asserting no change.
      async function settle() {
        function tick() {
          return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)))
        }
        await preview.locator("body").evaluate(tick)
        await page.evaluate(tick)
        await preview.locator("body").evaluate(tick)
        await page.evaluate(tick)
      }
      async function focusCanvas() {
        await page.evaluate(() => {
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
        })
      }
      // Focus without clicking: a click would select an element while a selection mode is active.
      async function focusPreview() {
        await frame.focus()
        await preview.locator("#intro").evaluate((intro) => {
          intro.tabIndex = -1
          intro.focus()
        })
      }
      async function press(origin, key) {
        if (origin === "canvas") await focusCanvas()
        else await focusPreview()
        await page.keyboard.press(key)
      }
      async function visibleAlerts() {
        const texts = []
        for (const scope of [page, preview]) {
          const alerts = scope.getByRole("alert")
          for (let index = 0; index < (await alerts.count()); index += 1) {
            const alert = alerts.nth(index)
            if (await alert.isVisible()) texts.push((await alert.innerText()).trim())
          }
        }
        return texts
      }
      await run({ page, frame, preview, ui, hub, state, settle, press, visibleAlerts, setPhase })
    },
  )
}

const origins = ["canvas", "preview"]

describe("Canvas keyboard shortcuts", () => {
  it("toggles Options with O without focusing Move options and returns focus on close", async () => {
    await withReviewCanvas("Options shortcut", async ({ ui, press, setPhase }) => {
      for (const origin of origins) {
        setPhase(`open Options from the ${origin}`)
        await press(origin, "o")
        await ui.options.waitFor()
        expect(await ui.optionsButton.getAttribute("aria-expanded")).toBe("true")
        expect(
          await ui.move.evaluate((handle) => ({
            focused: document.activeElement === handle,
            ring: handle.matches(":focus-visible, :hover"),
          })),
        ).toEqual({ focused: false, ring: false })

        setPhase(`close Options from the ${origin}`)
        await press(origin, "o")
        await ui.options.waitFor({ state: "detached" })
        await expect
          .poll(() => ui.optionsButton.evaluate((button) => document.activeElement === button))
          .toBe(true)
      }
    })
  })

  it.each(origins)("toggles comments, Pick & polish, and Escape from the %s", async (origin) => {
    await withReviewCanvas(`Review shortcuts from the ${origin}`, async (canvas) => {
      const { ui, press, state, setPhase } = canvas
      setPhase("C starts and cancels comment selection")
      await press(origin, "c")
      await ui.cancelComment.waitFor()
      await press(origin, "c")
      await ui.addComment.waitFor()

      setPhase("Shift+C toggles the Comments sidebar")
      await press(origin, "Shift+C")
      await ui.sidebar.waitFor()
      expect(await ui.comments.getAttribute("aria-expanded")).toBe("true")
      await press(origin, "Shift+C")
      await ui.sidebar.waitFor({ state: "hidden" })

      setPhase("S toggles Pick & polish selection")
      const commentShortcutReady = canvas.preview.locator('html[data-comment-shortcut="true"]')
      if (origin === "preview") await commentShortcutReady.waitFor()
      await press(origin, "s")
      await expect.poll(() => ui.pick.getAttribute("aria-pressed")).toBe("true")
      // Source capture finishes before the preview starts selecting.
      await canvas.preview.locator("[data-replica-canvas-bridge]").first().waitFor()
      if (origin === "preview")
        await canvas.preview.locator('html[data-comment-shortcut="false"]').waitFor()
      await press(origin, "s")
      await expect.poll(() => ui.pick.getAttribute("aria-pressed")).toBe("false")

      if (origin === "preview") {
        setPhase("switch from Pick & polish to comments inside the preview")
        await expect.poll(() => ui.addComment.isEnabled()).toBe(true)
        await commentShortcutReady.waitFor()
        await press(origin, "c")
        await ui.cancelComment.waitFor()
        // The preview handles Escape only after it starts selecting.
        await canvas.preview.locator("[data-replica-canvas-bridge]").first().waitFor()
        setPhase("Escape cancels selection inside the preview")
        await press(origin, "Escape")
        await ui.addComment.waitFor()
        await canvas.preview.locator('html[data-selection-shortcut="true"]').waitFor()
        await press(origin, "s")
        await expect.poll(() => ui.pick.getAttribute("aria-pressed")).toBe("true")
        // Source capture finishes before the preview starts selecting.
        await canvas.preview.locator("[data-replica-canvas-bridge]").first().waitFor()
        await press(origin, "Escape")
        await expect.poll(() => ui.pick.getAttribute("aria-pressed")).toBe("false")
      }

      setPhase("Escape closes an open conversation")
      await press("canvas", "Shift+C")
      await ui.thread.click()
      await ui.conversation.waitFor()
      if (origin === "canvas") await canvas.page.keyboard.press("Escape")
      else {
        await canvas.frame.focus()
        await canvas.page.keyboard.press("Escape")
      }
      await ui.conversation.waitFor({ state: "detached" })
      expect(await state()).toMatchObject({ commenting: false, picking: "false", options: false })
    })
  })

  it.each(origins)(
    "keeps comment selection while Shift+C closes and reopens the sidebar from the %s",
    async (origin) => {
      await withReviewCanvas(`Comment selection from the ${origin}`, async ({ ui, press }) => {
        await press(origin, "c")
        await ui.cancelComment.waitFor()
        for (const expanded of ["true", "false", "true"]) {
          await press(origin, "Shift+C")
          await expect.poll(() => ui.comments.getAttribute("aria-expanded")).toBe(expanded)
          expect(await ui.cancelComment.isVisible()).toBe(true)
        }
      })
    },
  )

  it("ignores shortcuts while typing or while a dialog or menu is open", async () => {
    await withReviewCanvas("Blocked shortcuts", async (canvas) => {
      const { page, preview, ui, state, settle, setPhase } = canvas
      const idle = { sidebar: "false", commenting: false, picking: "false", options: false }
      expect(await state()).toEqual(idle)
      async function typeShortcuts(where) {
        setPhase(`shortcuts ignored: ${where}`)
        for (const key of ["c", "Shift+C", "o", "s"]) await page.keyboard.press(key)
        await settle()
        expect(await state()).toEqual(idle)
      }

      await page.getByRole("textbox", { name: /address/i }).focus()
      await typeShortcuts("Canvas address input")
      await preview.locator("#project-name").click()
      await typeShortcuts("preview input")
      await preview.locator("#project-notes").click()
      await typeShortcuts("preview textarea")

      await preview.locator("#rename").click()
      await preview.getByRole("dialog", { name: "Rename project" }).waitFor()
      await typeShortcuts("preview dialog")
      await preview.getByRole("button", { name: "Close" }).click()

      await preview.locator("#more").click()
      await preview.getByRole("menu").waitFor()
      await typeShortcuts("preview menu")
      await preview.getByRole("menuitem", { name: "Archive" }).press("Escape")
      await preview.locator("#more").click()
      await preview.getByRole("menu").waitFor({ state: "detached" })

      await ui.addComment.click()
      await page.getByRole("menu").waitFor()
      await typeShortcuts("Canvas menu")
      await page.keyboard.press("Escape")
      await page.getByRole("menu").waitFor({ state: "detached" })

      await canvas.press("canvas", "Shift+C")
      await ui.thread.click()
      await ui.conversation.waitFor()
      const reply = ui.conversation.getByRole("textbox", { name: reviewCommentsCopy.replyLabel })
      await reply.click()
      setPhase("shortcuts ignored: Canvas dialog")
      for (const key of ["c", "o", "s"]) await page.keyboard.press(key)
      await settle()
      expect(await reply.inputValue()).toBe("cos")
      expect(await state()).toEqual({ ...idle, sidebar: "true" })
      await ui.conversation
        .getByRole("button", { name: reviewCommentsCopy.backToCommentsLabel })
        .focus()
      for (const key of ["c", "o", "s"]) await page.keyboard.press(key)
      await settle()
      expect(await state()).toEqual({ ...idle, sidebar: "true" })
    })
  })
})

describe("Canvas comment navigation", () => {
  it("blocks browser navigation until the anchored comment draft is discarded", async () => {
    await withReviewCanvas("Comment draft navigation", async (canvas) => {
      const { page, preview, ui, press, setPhase } = canvas
      page.setDefaultTimeout(10_000)
      const address = page.getByRole("textbox", { name: copy.browserAddress })
      const back = page.getByRole("button", { name: copy.browserBack, exact: true })
      const forward = page.getByRole("button", { name: copy.browserForward, exact: true })
      const reload = page.getByRole("button", { name: copy.browserReload })
      const projectName = preview.getByRole("textbox", { name: "Project name" })

      async function expectPreviewPath(pathname) {
        await expect
          .poll(() => projectName.evaluate((input) => input.ownerDocument.location.pathname))
          .toBe(pathname)
      }

      async function openAddress(pathname) {
        await address.fill(pathname)
        await address.press("Enter")
        await expectPreviewPath(pathname)
      }

      setPhase("prepare history on both sides of the draft")
      await openAddress("/projects")
      await openAddress("/archive")

      const previewOrigin = await projectName.evaluate(() => window.location.origin)
      const archiveBridge = preview.locator("html[data-comment-shortcut-nonce]")
      const archiveNonce = await archiveBridge.getAttribute("data-comment-shortcut-nonce")
      const projectsUrl = new URL("/projects", previewOrigin).href
      const releaseProjects = Promise.withResolvers()
      await page.route(
        projectsUrl,
        async (route) => {
          const response = await route.fetch()
          await releaseProjects.promise
          await route.fulfill({ response })
        },
        { times: 1 },
      )
      try {
        setPhase("wait for the old preview to reply while Back is loading")
        await Promise.all([
          page.waitForRequest(
            (request) => request.url() === projectsUrl && request.isNavigationRequest(),
          ),
          back.click(),
        ])
        // Keep /archive alive long enough to reply to a real bridge heartbeat.
        await page.waitForFunction(
          ({ origin, title, nonce }) =>
            new Promise((resolve) => {
              const iframe = document.querySelector(`iframe[title="${title}"]`)
              function receive(event) {
                if (
                  event.source !== iframe?.contentWindow ||
                  event.origin !== origin ||
                  event.data?.type !== "replica:canvas:ready" ||
                  event.data.nonce !== nonce ||
                  event.data.route?.pathname !== "/archive"
                )
                  return
                window.removeEventListener("message", receive)
                resolve(true)
              }
              window.addEventListener("message", receive)
            }),
          { origin: previewOrigin, title: copy.prototypeFrameTitle(name), nonce: archiveNonce },
        )
      } finally {
        releaseProjects.resolve()
      }
      await expectPreviewPath("/projects")

      setPhase("open an anchored comment")
      await expect.poll(() => ui.addComment.isEnabled()).toBe(true)
      await press("canvas", "c")
      await ui.cancelComment.waitFor()
      // The selection surface receives this pointer click over the preview button.
      await preview.locator('[data-replica-canvas-bridge][style*="cursor: crosshair"]').waitFor()
      await preview.getByRole("button", { name: "Save", exact: true }).click({ force: true })
      const composer = page.getByRole("dialog", { name: reviewCommentsCopy.composerHeading })
      await composer
        .getByRole("textbox", { name: reviewCommentsCopy.composerLabel })
        .fill("Make Save clearer.")

      setPhase("block Back, Forward, Reload and the address input")
      for (const control of [back, forward, reload, address]) {
        expect.soft(await control.isDisabled(), `${control} should block navigation`).toBe(true)
      }

      setPhase("discard the draft")
      await composer
        .getByRole("button", { name: reviewCommentsCopy.closeComposerLabel })
        .last()
        .click()
      await composer.getByRole("button", { name: reviewCommentsCopy.discardButtonLabel }).click()
      await composer.waitFor({ state: "detached" })

      setPhase("navigate after discarding the draft")
      await back.click()
      await expectPreviewPath("/")
      await forward.click()
      await expectPreviewPath("/projects")
      await projectName.fill("Unsubmitted preview input")
      await reload.click()
      await expect.poll(() => projectName.inputValue()).toBe("")
      await openAddress("/settings")
    })
  })
})

describe("Canvas preview navigation", () => {
  it("updates the address when the preview navigates after a 204 response", async () => {
    await withReviewCanvas("Preview navigation after a 204 response", async (canvas) => {
      const { page, preview, setPhase } = canvas
      const address = page.getByRole("textbox", { name: copy.browserAddress })
      const intro = preview.locator("#intro")
      const noContent = new URL("/no-content", await intro.evaluate(() => window.location.origin))
      await page.route(noContent.href, (route) =>
        route.request().resourceType() === "document"
          ? route.fulfill({ status: 204 })
          : route.fallback(),
      )

      setPhase("submit a preview address that returns no content")
      await address.fill(noContent.pathname)
      const [response] = await Promise.all([
        page.waitForResponse(
          (response) =>
            response.url() === noContent.href && response.request().isNavigationRequest(),
        ),
        address.press("Enter"),
      ])
      expect(response.status()).toBe(204)

      setPhase("follow the route reported by the still-visible preview")
      await intro.evaluate(() => history.pushState(null, "", "/in-page"))
      await expect.poll(async () => new URL(await address.inputValue()).pathname).toBe("/in-page")
    })
  })
})

describe("Canvas comment errors", () => {
  it("shows a comment load failure in the sidebar and recovers with Retry", async () => {
    await withReviewCanvas(
      "Comment load failure",
      async ({ ui, hub, press, visibleAlerts }) => {
        await press("canvas", "Shift+C")
        await ui.sidebar.getByRole("alert").waitFor()
        const alerts = await visibleAlerts()
        expect(alerts).toHaveLength(1)
        expect(alerts[0]).toContain(reviewCommentsCopy.loadErrorLabel)
        expect(await ui.notifications.getByRole("alert").count()).toBe(0)

        hub.commentsFail = false
        await ui.sidebar.getByRole("button", { name: reviewCommentsCopy.retryLabel }).click()
        await ui.thread.waitFor()
        expect(await visibleAlerts()).toEqual([])
      },
      { commentsFail: true },
    )
  })

  it("shows exactly one notification when saving a comment or reply fails", async () => {
    await withReviewCanvas("Comment save failure", async (canvas) => {
      const { page, preview, ui, hub, press, visibleAlerts, setPhase } = canvas
      hub.saveFail = true
      async function expectOneNotification(...parts) {
        await ui.notifications.getByRole("alert").waitFor()
        for (const part of parts) await ui.notifications.getByText(part).waitFor()
        expect(await ui.notifications.getByRole("alert").count()).toBe(1)
        expect(await visibleAlerts()).toEqual([
          await ui.notifications
            .getByRole("alert")
            .innerText()
            .then((text) => text.trim()),
        ])
        await ui.notifications
          .getByRole("button", { name: copy.dismissCommentNotification })
          .click()
        await ui.notifications.getByRole("alert").waitFor({ state: "detached" })
      }

      setPhase("new comment fails")
      await press("canvas", "c")
      await ui.cancelComment.waitFor()
      // The bridge's selection surface receives this pointer click over the target.
      await preview.locator("[data-replica-canvas-bridge]").first().waitFor()
      await preview.locator("#save").click({ force: true })
      const composer = page.getByRole("dialog", { name: reviewCommentsCopy.composerLabel })
      await composer
        .getByRole("textbox", { name: reviewCommentsCopy.composerLabel })
        .fill("Make Save clearer.")
      await composer.getByRole("button", { name: reviewCommentsCopy.submitLabel }).click()
      await expectOneNotification()
      await composer
        .getByRole("button", { name: reviewCommentsCopy.closeComposerLabel })
        .last()
        .click()
      const discard = page.getByRole("button", { name: reviewCommentsCopy.discardButtonLabel })
      await discard.or(ui.addComment).first().waitFor()
      if (await discard.isVisible()) await discard.click()
      await composer.waitFor({ state: "detached" })

      setPhase("reply fails")
      await press("canvas", "Shift+C")
      await ui.thread.click()
      await ui.conversation
        .getByRole("textbox", { name: reviewCommentsCopy.replyLabel })
        .fill("Agreed.")
      await ui.conversation.getByRole("button", { name: reviewCommentsCopy.replyLabel }).click()
      await expectOneNotification(reviewCommentsCopy.replyErrorLabel)

      setPhase("rate-limited reply fails")
      hub.saveFail = false
      hub.rateLimited = true
      await ui.conversation
        .getByRole("textbox", { name: reviewCommentsCopy.replyLabel })
        .fill("Agreed.")
      await ui.conversation.getByRole("button", { name: reviewCommentsCopy.replyLabel }).click()
      // A rate limit adds its detail to the reply error instead of a separate notice.
      await expectOneNotification(reviewCommentsCopy.replyErrorLabel, rateLimitDetail)
    })
  })
})
