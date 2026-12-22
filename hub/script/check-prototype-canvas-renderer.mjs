import assert from "node:assert/strict"

import { createImprovementNotes } from "../../.github/extensions/replica-prototype/improvement-notes/index.mjs"
import { withCanvasBrowser } from "./canvas-browser-harness/index.mjs"

await withCanvasBrowser(
  {
    label: "Packaged renderer smoke",
    name: "Renderer smoke",
    route: "/projects?view=active#list",
    prototypeHtml:
      '<!doctype html><html><head><title>Projects</title></head><body><button id="save">Save project</button><button id="preview">Preview changes</button></body></html>',
  },
  async ({ canvas, context, session, dispatched, directory, openPage, setPhase }) => {
    const store = createImprovementNotes(
      () => context,
      session,
      async () => null,
      { directory },
    )
    const page = await openPage()
    await page.route("**/api/**", async (route) => {
      const pathname = new URL(route.request().url()).pathname
      // Keep notes, source capture, and batch persistence on the real disk API.
      if (pathname.startsWith("/api/improvement-notes")) return route.continue()
      if (pathname === "/api/state" || pathname === "/api/refresh")
        return route.fulfill({
          json: {
            name: "Renderer smoke",
            stats: { branch: "prototype", commitSha: "a".repeat(40), workingTree: "clean" },
            publishRequest: { state: "idle", requestedAt: null },
          },
        })
      if (pathname === "/api/agent/next") return route.fulfill({ json: { command: null } })
      return route.fulfill({ json: { state: "unconfigured" } })
    })
    const cards = page.getByRole("button", { name: /^Open improvement:/ })
    const dialog = page.getByRole("dialog", { name: "Improvement", exact: true })
    const deletion = page.getByRole("alertdialog", {
      name: "Delete this improvement?",
      exact: true,
    })
    function fix(count) {
      return page.getByRole("button", {
        name: `Fix all, ${count} pending ${count === 1 ? "request" : "requests"}`,
        exact: true,
      })
    }
    async function filter(name) {
      await page.getByRole("button", { name: /^Filter improvement notes:/ }).click()
      await page.getByRole("menuitemradio", { name, exact: true }).click()
    }
    async function requestDeletion(id) {
      await page.getByRole("button", { name: `Improvement actions: ${id}`, exact: true }).click()
      await page.getByRole("menuitem", { name: "Delete improvement", exact: true }).click()
      await deletion.waitFor()
    }
    async function answer(batch, message) {
      await store.results({
        batchId: batch.id,
        results: [
          {
            localId: batch.notes[0].localId,
            revision: batch.notes[0].revision,
            status: "ready",
            message,
          },
        ],
      })
    }

    setPhase("select preview target and save locally")
    await Promise.all([
      page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/improvement-notes/sync" && response.ok(),
      ),
      page.goto(canvas.url),
    ])
    const picker = page
      .getByRole("group", { name: "Pick & polish", exact: true })
      .getByRole("button", { name: /^(Pick & polish|Cancel selection)$/ })
    assert.equal(await picker.getAttribute("aria-pressed"), "false")
    assert.equal(await picker.getAttribute("aria-keyshortcuts"), "S")
    const emptyNotesToggle = page.getByRole("button", {
      name: "Open improvement notes (0)",
      exact: true,
    })
    assert.equal(await emptyNotesToggle.getAttribute("aria-expanded"), "false")
    await emptyNotesToggle.click()
    assert.ok(await fix(0).isDisabled())
    await picker.click()
    const preview = page.frameLocator('iframe[title="Renderer smoke prototype"]')
    const selectionSurface = preview.locator(
      '[data-replica-canvas-bridge][style*="cursor: crosshair"]',
    )
    const composer = page.getByRole("dialog", { name: "Add improvement note", exact: true })
    async function saveNote(target, body) {
      await selectionSurface.waitFor()
      // The bridge's selection surface receives this real pointer click over the target.
      await preview.getByRole("button", { name: target, exact: true }).click({ force: true })
      await composer.getByRole("textbox", { name: "What should change?", exact: true }).fill(body)
      await composer.getByRole("button", { name: "Save", exact: true }).click()
      await composer.waitFor({ state: "hidden" })
      assert.equal(await picker.getAttribute("aria-pressed"), "true")
    }
    await saveNote("Save project", "Make the save action clearer.")

    setPhase("select a second preview target without leaving Pick & polish")
    const secondaryBody = "Show what the preview includes."
    await saveNote("Preview changes", secondaryBody)
    const secondary = (await store.load()).notes.find((note) => note.body === secondaryBody)
    assert.ok(secondary?.source)
    assert.equal(secondary.anchor.selector, "#preview")
    await page.locator('button[aria-keyshortcuts="S"][aria-pressed="true"]:enabled').waitFor()
    await picker.focus()
    await page.keyboard.press("Escape")
    await page.locator('button[aria-keyshortcuts="S"][aria-pressed="false"]').waitFor()
    await page.getByRole("button", { name: "Open improvement notes (2)", exact: true }).click()
    await requestDeletion(secondary.id)
    await deletion.getByRole("button", { name: "Delete improvement", exact: true }).click()
    await deletion.waitFor({ state: "hidden" })
    await page.getByRole("button", { name: "Open improvement notes (1)", exact: true }).waitFor()
    await cards.first().waitFor()
    assert.equal(await cards.count(), 1)
    let state = await store.load()
    assert.equal(state.notes.length, 1)
    assert.equal(state.notes[0].body, "Make the save action clearer.")
    assert.equal(state.notes[0].anchor.selector, "#save")
    assert.deepEqual(state.notes[0].anchor.route, {
      pathname: "/projects",
      search: "?view=active",
      hash: "#list",
    })
    assert.equal(state.notes[0].status, "open")
    assert.equal(dispatched.length, 0)

    setPhase("explicit first batch")
    await fix(1).click()
    await page.getByText("In progress", { exact: true }).waitFor()
    state = await store.load()
    const first = await store.batch({ batchId: state.activeBatch })
    assert.equal(dispatched.length, 1)
    assert.deepEqual(first.notes[0].requestIds, [state.notes[0].localId])
    assert.ok(await fix(0).isDisabled())

    setPhase("follow-up while the captured batch is pending")
    await cards.first().click()
    await dialog
      .getByRole("textbox", { name: "Follow-up", exact: true })
      .fill("Keep the existing shortcut.")
    const followUpSaved = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/improvement-notes" &&
        response.request().method() === "POST" &&
        response.request().postDataJSON()?.operation === "follow-up" &&
        response.ok(),
    )
    await dialog.getByRole("button", { name: "Add follow-up", exact: true }).click()
    await followUpSaved
    await dialog.getByText("Keep the existing shortcut.", { exact: true }).waitFor()
    state = await store.load()
    const followUp = state.notes[0].thread.messages.find((message) => message.role === "author")
    assert.ok(followUp)
    assert.equal(dispatched.length, 1)
    assert.deepEqual(await store.batch({ batchId: first.id }), first)
    await answer(first, "The save action is clearer.")
    await dialog.getByText("The save action is clearer.", { exact: true }).waitFor()
    state = await store.load()
    assert.equal(state.notes[0].status, "open")
    assert.equal(dispatched.length, 1)
    assert.ok(await fix(1).isEnabled())
    await dialog.getByRole("button", { name: "Close improvement", exact: true }).click()
    await filter("Ready to review")
    assert.equal(await cards.count(), 0)
    await filter("Active notes")
    await cards.first().waitFor()

    setPhase("explicit subsequent batch answers only the follow-up")
    await fix(1).click()
    await page.getByText("In progress", { exact: true }).waitFor()
    state = await store.load()
    const second = await store.batch({ batchId: state.activeBatch })
    assert.notEqual(second.id, first.id)
    assert.deepEqual(second.notes[0].requestIds, [followUp.id])
    assert.equal(dispatched.length, 2)
    await answer(second, "The existing shortcut is preserved.")
    await page.getByText("Ready to review", { exact: true }).waitFor()
    assert.equal((await store.load()).notes[0].status, "ready")
    await cards.first().click()
    await dialog.getByText("The existing shortcut is preserved.", { exact: true }).waitFor()
    if (process.env.REPLICA_CANVAS_SCREENSHOT)
      await page.screenshot({ path: process.env.REPLICA_CANVAS_SCREENSHOT, fullPage: true })
    await dialog.getByRole("button", { name: "Close improvement", exact: true }).click()

    setPhase("resolve and filter")
    await page.getByRole("button", { name: "Improvement actions: 1", exact: true }).click()
    await page.getByRole("menuitem", { name: "Mark as resolved", exact: true }).click()
    await cards.first().waitFor({ state: "hidden" })
    await filter("Resolved")
    await cards.first().waitFor()
    const saved = (await store.load()).notes
    assert.equal(saved[0].status, "resolved")
    assert.equal(saved[0].body, "Make the save action clearer.")
    assert.deepEqual(
      saved[0].thread.messages.map(({ role, body }) => ({ role, body })),
      [
        { role: "author", body: "Keep the existing shortcut." },
        { role: "copilot", body: "The save action is clearer." },
        { role: "copilot", body: "The existing shortcut is preserved." },
      ],
    )

    setPhase("reload retains local history")
    await page.reload()
    const reloadedNotesToggle = page.getByRole("button", {
      name: /^Open improvement notes \(/,
    })
    assert.equal(await reloadedNotesToggle.getAttribute("aria-expanded"), "false")
    assert.equal(await picker.getAttribute("aria-pressed"), "false")
    await reloadedNotesToggle.click()
    await filter("Resolved")
    await cards.first().click()
    for (const body of [saved[0].body, ...saved[0].thread.messages.map((message) => message.body)])
      await dialog.getByText(body, { exact: true }).waitFor()
    const reloaded = createImprovementNotes(
      () => context,
      session,
      async () => null,
      { directory },
    )
    assert.deepEqual((await reloaded.load()).notes, saved)
    assert.equal(dispatched.length, 2)

    setPhase("confirmed deletion")
    await dialog.getByRole("button", { name: "Close improvement", exact: true }).click()
    await requestDeletion(1)
    assert.equal((await store.load()).notes.length, 1)
    await deletion.getByRole("button", { name: "Delete improvement", exact: true }).click()
    await deletion.waitFor({ state: "hidden" })
    await cards.first().waitFor({ state: "hidden" })
    assert.equal((await reloaded.load()).notes.length, 0)
    assert.equal(dispatched.length, 2)

    setPhase("prepare isolated blocked notes for overlapping row menus")
    // Keep the blocked badge on the author's line while the name extends beneath the menu.
    const menuStore = createImprovementNotes(
      () => context,
      session,
      async () => ({
        origin: "https://hub.example.test",
        status: async () => ({
          state: "undiscovered",
          repositoryAuthorized: true,
          repository: context.target.repository,
          branch: context.target.branch,
          viewerId: 1,
          viewerLogin: "menu-overlap-reviewer",
        }),
      }),
      { directory, readProfile: async () => ({ avatarUrl: null, error: null }) },
    )
    state = await menuStore.load()
    for (let index = 0; index < 8; index++)
      state = await menuStore.save({
        ...state,
        operation: "create",
        body: `Blocked menu fixture ${index + 1}`,
        anchor: saved[0].anchor,
      })
    state = await store.fix(state)
    const blockedBatch = await store.batch({ batchId: state.activeBatch })
    await store.results({
      batchId: blockedBatch.id,
      results: blockedBatch.notes.map((note) => ({
        localId: note.localId,
        revision: note.revision,
        status: "blocked",
        message: "Fixture work could not be completed.",
      })),
    })
    const blockedNotes = (await store.load()).notes
    assert.ok(blockedNotes.every((note) => note.status === "blocked"))
    const menu = page.getByRole("menu", { name: /^Improvement actions:/ })
    const list = page.locator(".thread-sample__list")

    for (const viewport of [
      { width: 1280, height: 720 },
      { width: 390, height: 844 },
    ]) {
      for (const colorScheme of ["light", "dark"]) {
        setPhase(`blocked menu stacking at ${viewport.width}px in ${colorScheme}`)
        await page.setViewportSize(viewport)
        await page.emulateMedia({ colorScheme, reducedMotion: "reduce" })
        await page.reload()
        await page.getByRole("button", { name: /^Open improvement notes \(/ }).click()
        await cards.nth(1).waitFor()
        // The restored sync warning can shift every row after opening the sidebar.
        await page.getByText(/^This local improvement has no captured source\./).waitFor({
          state: "hidden",
        })
        await page.evaluate(() => document.fonts.ready)
        const rows = page.locator(".thread-sample__card")
        const firstActions = rows.first().getByRole("button", {
          name: /^Improvement actions:/,
        })
        const geometry = await firstActions.evaluate((button) => {
          const row = button.closest(".thread-sample__card")
          const bounds = row.getBoundingClientRect()
          const listElement = row.closest(".thread-sample__list")
          const actions = button.getBoundingClientRect()
          const body = row.querySelector(".review-comment-row__body").getBoundingClientRect()
          return {
            actionWidth: actions.width,
            actionHeight: actions.height,
            actionWithinRow: actions.left >= bounds.left && actions.right <= bounds.right,
            textOverlapsActions:
              body.left < actions.right &&
              body.right > actions.left &&
              body.top < actions.bottom &&
              body.bottom > actions.top,
            scrollOverflow: listElement.scrollWidth - listElement.clientWidth,
          }
        })
        console.log(JSON.stringify({ viewport: viewport.width, colorScheme, geometry }))
        assert.ok(
          geometry.actionWidth >= 24 && geometry.actionHeight >= 24,
          "Actions retain a target of at least 24px in both dimensions",
        )
        assert.ok(geometry.actionWithinRow, "Actions stay within their row")
        assert.equal(geometry.textOverlapsActions, false, "Wrapped row text stays clear of actions")
        assert.equal(geometry.scrollOverflow, 0, "Rows do not overflow horizontally")
        await firstActions.click()
        await menu.getByRole("menuitem", { name: "Retry", exact: true }).waitFor()
        const deleteItem = menu.getByRole("menuitem", {
          name: "Delete improvement",
          exact: true,
        })

        async function assertMenuAboveSibling() {
          const probes = await rows.nth(1).evaluate((row) => {
            const overlay = document.querySelector('[role="menu"]')
            const bounds = overlay.getBoundingClientRect()
            return [".review-comment-row__author", "button[aria-haspopup]"].map((selector) => {
              const sibling = row.querySelector(selector).getBoundingClientRect()
              const left = Math.max(bounds.left, sibling.left)
              const right = Math.min(bounds.right, sibling.right)
              const top = Math.max(bounds.top, sibling.top)
              const bottom = Math.min(bounds.bottom, sibling.bottom)
              const x = (left + right) / 2
              const y = (top + bottom) / 2
              const stack = document.elementsFromPoint(x, y)
              return {
                selector,
                overlaps: right > left && bottom > top,
                intersection: { left, right, top, bottom },
                menu: bounds.toJSON(),
                sibling: sibling.toJSON(),
                menuOnTop: overlay.contains(document.elementFromPoint(x, y)),
                siblingBelow: stack.some((element) => row.contains(element)),
              }
            })
          })
          for (const probe of probes) {
            assert.ok(
              probe.overlaps,
              `Menu must overlap the following row: ${JSON.stringify(probe)}`,
            )
            assert.ok(probe.siblingBelow, `Probe must include the sibling's ${probe.selector}`)
            assert.ok(probe.menuOnTop, `Menu must hit-test above the sibling's ${probe.selector}`)
          }
        }

        await deleteItem.click({ trial: true })
        await assertMenuAboveSibling()
        const sibling = await rows.nth(1).boundingBox()
        const menuBounds = await menu.boundingBox()
        assert.ok(sibling && menuBounds)
        // Hover the uncovered row gutter, not the overlay, to activate its real hover layer.
        assert.ok(sibling.x + 2 < menuBounds.x)
        await rows.nth(1).hover({ position: { x: 2, y: sibling.height / 2 } })
        const hoveredRow = await rows.nth(1).evaluate((row) => {
          const bounds = row.getBoundingClientRect()
          return {
            matches: row.matches(":hover"),
            target: document
              .elementFromPoint(bounds.left + 2, bounds.top + bounds.height / 2)
              ?.outerHTML.slice(0, 200),
            hovered: [...document.querySelectorAll(":hover")].map((element) => element.className),
          }
        })
        assert.ok(
          hoveredRow.matches,
          `The uncovered row gutter should hover: ${JSON.stringify(hoveredRow)}`,
        )
        await deleteItem.click({ trial: true })
        await assertMenuAboveSibling()
        await deleteItem.click()
        await deletion.waitFor()
        const firstBody = await cards.first().getAttribute("aria-label")
        assert.equal(
          await deletion.locator("blockquote").innerText(),
          firstBody.replace("Open improvement: ", ""),
        )
        assert.deepEqual((await store.load()).notes, blockedNotes)
        await deletion
          .getByRole("button", { name: "Cancel", exact: true })
          .filter({ hasText: /^Cancel$/ })
          .click()
        await deletion.waitFor({ state: "hidden" })
        assert.ok(await firstActions.evaluate((element) => element === document.activeElement))

        await firstActions.click()
        await menu.waitFor()
        await page.keyboard.press("Escape")
        await menu.waitFor({ state: "hidden" })
        assert.ok(await firstActions.evaluate((element) => element === document.activeElement))
        await firstActions.click()
        await menu.waitFor()
        await page.getByRole("heading", { name: "Pick & polish", exact: true }).click()
        await menu.waitFor({ state: "hidden" })

        setPhase(`scrolled blocked menu at ${viewport.width}px in ${colorScheme}`)
        const listBounds = await list.boundingBox()
        assert.ok(listBounds)
        await page.mouse.move(listBounds.x + 8, listBounds.y + listBounds.height / 2)
        await page.mouse.wheel(0, 160)
        await page.waitForFunction(
          () => document.querySelector(".thread-sample__list").scrollTop > 0,
        )
        const scrolledActions = rows.nth(3).getByRole("button", {
          name: /^Improvement actions:/,
        })
        await scrolledActions.click()
        await menu.waitFor()
        const scrollTop = await list.evaluate((element) => element.scrollTop)
        const scrolledDelete = menu.getByRole("menuitem", {
          name: "Delete improvement",
          exact: true,
        })
        assert.ok(
          await scrolledDelete.evaluate((element) => {
            const bounds = element.getBoundingClientRect()
            return element.contains(
              document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2),
            )
          }),
          "A scrolled menu item must not be clipped or covered",
        )
        await scrolledDelete.click()
        await deletion.waitFor()
        assert.equal(
          await deletion.locator("blockquote").innerText(),
          (await cards.nth(3).getAttribute("aria-label")).replace("Open improvement: ", ""),
        )
        await page.keyboard.press("Escape")
        await deletion.waitFor({ state: "hidden" })
        assert.ok(await scrolledActions.evaluate((element) => element === document.activeElement))
        assert.equal(await list.evaluate((element) => element.scrollTop), scrollTop)
        assert.deepEqual((await store.load()).notes, blockedNotes)
      }
    }

    setPhase("unsaved follow-up prevents opening overlapping menus")
    await cards.first().click()
    const draft = dialog.getByRole("textbox", { name: "Follow-up", exact: true })
    await draft.fill("Unsaved fixture follow-up")
    const actions = page.getByRole("button", { name: /^Improvement actions:/ })
    assert.ok(await actions.nth(0).isDisabled())
    assert.ok(await actions.nth(1).isDisabled())
    assert.equal(await menu.count(), 0)
    await draft.fill("")
    await dialog.getByRole("button", { name: "Close improvement", exact: true }).click()
    assert.ok(await actions.first().isEnabled())
    assert.deepEqual((await store.load()).notes, blockedNotes)
    console.log(
      "Packaged renderer smoke passed: local notes, explicit batches, persisted history, and overlapping blocked-note menus.",
    )
  },
)
