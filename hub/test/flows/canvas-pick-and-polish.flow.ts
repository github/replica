import { expect, it } from "vitest"

import { createImprovementNotes } from "../../../.github/extensions/replica-prototype/improvement-notes/index.mjs"
import { withCanvasServer } from "../../script/canvas-browser-harness/index.mjs"
import { recordFlow } from "./record-flow"

const name = "Release checklist"
const body = "Make the publish action easier to find."
// The stand-in session never reaches Copilot, so the recorded result must not claim a real fix.
const result = "Recording-only result. Copilot did not change this prototype."

it("fixes and resolves a Pick & polish note in the packaged canvas", async () => {
  let notes: ReturnType<typeof createImprovementNotes> | undefined
  let dispatched: readonly { prompt: string }[] = []

  await recordFlow(
    { id: "canvas-pick-and-polish", title: "Fix a prototype note with Pick & polish" },
    async ({ page, url, step, pause, click, checkpoint }) => {
      if (!notes) throw new Error("The canvas notes store is unavailable.")
      const store = notes
      await Promise.all([
        page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname === "/api/improvement-notes/sync" && response.ok(),
        ),
        page.goto(url),
      ])
      const preview = page.getByTitle(`${name} prototype`, { exact: true }).contentFrame()
      const publish = preview.getByRole("button", { name: "Publish release", exact: true })
      await publish.waitFor()
      const picker = page
        .getByRole("group", { name: "Pick & polish", exact: true })
        .getByRole("button", { name: /^(Pick & polish|Cancel selection)$/ })
      await expect.poll(() => picker.getAttribute("aria-pressed")).toBe("false")

      await step("Pick the publish button")
      await pause()
      await click(picker)
      await preview.locator('[data-replica-canvas-bridge][style*="cursor: crosshair"]').waitFor()
      await click(publish)
      const composer = page.getByRole("dialog", { name: "Add improvement note", exact: true })
      const field = composer.getByRole("textbox", { name: "What should change?", exact: true })
      await field.waitFor()
      await checkpoint("target-selected", "The publish button is selected for a note")

      await step("Write and save the note")
      await pause()
      await click(field)
      await field.fill(body)
      await click(composer.getByRole("button", { name: "Save", exact: true }))
      await composer.waitFor({ state: "hidden" })
      await click(picker)
      await expect.poll(() => picker.getAttribute("aria-pressed")).toBe("false")
      await click(page.getByRole("button", { name: "Open improvement notes (1)", exact: true }))
      const card = page.getByRole("button", { name: /^Open improvement:/ })
      await card.waitFor()
      const [saved] = (await store.load()).notes
      expect(saved).toMatchObject({ body, status: "open", anchor: { selector: "#publish" } })
      expect(dispatched).toHaveLength(0)
      await checkpoint("note-saved", "The saved note waits in the notes sidebar")

      await step("Ask Copilot to fix all notes")
      await pause()
      await click(page.getByRole("button", { name: "Fix all, 1 pending request", exact: true }))
      await page.getByText("In progress", { exact: true }).waitFor()
      expect(dispatched).toHaveLength(1)
      await checkpoint("fix-requested", "The note is in progress after Fix all")

      const { activeBatch } = await store.load()
      const batch = await store.batch({ batchId: activeBatch })
      await store.results({
        batchId: batch.id,
        results: batch.notes.map(({ localId, revision }) => ({
          localId,
          revision,
          status: "ready",
          message: result,
        })),
      })
      await page.getByText("Ready to review", { exact: true }).waitFor()
      const dialog = page.getByRole("dialog", { name: "Improvement", exact: true })
      await step("Review the result")
      await pause()
      await click(card)
      await dialog.getByText(result, { exact: true }).waitFor()
      await checkpoint("result", "The note shows the synthetic Copilot result")

      await step("Resolve the note")
      await pause()
      await click(dialog.getByRole("button", { name: "Close improvement", exact: true }))
      await dialog.waitFor({ state: "hidden" })
      await click(page.getByRole("button", { name: /^Improvement actions:/ }))
      await click(page.getByRole("menuitem", { name: "Mark as resolved", exact: true }))
      await card.waitFor({ state: "hidden" })
      await click(page.getByRole("button", { name: /^Filter improvement notes:/ }))
      await click(page.getByRole("menuitemradio", { name: "Resolved", exact: true }))
      await card.waitFor()
      await expect.poll(async () => (await store.load()).notes[0]?.status).toBe("resolved")
      expect(dispatched).toHaveLength(1)
      await checkpoint("resolved", "The note is listed as resolved")
    },
    (record) =>
      withCanvasServer(
        {
          name,
          prototypeHtml: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>${name}</title>
    <style>
      body {
        margin: 0;
        color: #24292f;
        font: 16px/1.5 system-ui, sans-serif;
      }
      main {
        box-sizing: border-box;
        max-width: 38rem;
        margin: 4rem auto;
        padding: 2rem;
      }
      h1 {
        margin: 0;
        font-size: 2rem;
      }
      li {
        color: #59636e;
      }
      .actions {
        display: flex;
        gap: 0.75rem;
        margin-top: 2rem;
      }
      button {
        padding: 0.6rem 1rem;
        border: 1px solid #d0d7de;
        border-radius: 0.375rem;
        background: #f6f8fa;
        font: inherit;
      }
    </style>
  </head>
  <body>
    <main>
      <h1>${name}</h1>
      <ul>
        <li>Changelog reviewed</li>
        <li>Migration notes published</li>
        <li>Support team briefed</li>
      </ul>
      <div class="actions">
        <button id="save">Save draft</button>
        <button id="publish">Publish release</button>
      </div>
    </main>
  </body>
</html>`,
        },
        (fixture) => {
          notes = createImprovementNotes(
            () => fixture.context,
            fixture.session,
            () => Promise.resolve(null),
            { directory: fixture.directory },
          )
          dispatched = fixture.dispatched
          return record({ url: fixture.canvas.url, artifactDirectory: fixture.workspace })
        },
      ),
  )
})
