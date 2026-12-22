import { execFileSync } from "node:child_process"
import { appendFile, writeFile } from "node:fs/promises"
import { join } from "node:path"

import { expect, it } from "vitest"

import { createImprovementNotes } from "../../../.github/extensions/replica-prototype/improvement-notes/index.mjs"
import { withCanvasServer } from "../../script/canvas-browser-harness/index.mjs"
import { simulateUnpublishedCanvas } from "../flow-fixtures/simulate-canvas-remote"
import { recordFlow } from "./record-flow"

const name = "Release checklist"
const body = "Make the publish action easier to find."
const followUp = "Clarify that publishing makes the release public."
const draftNote = "Explain where saved drafts can be found."
const migrationNote = "Call out who reviews migration notes."
// The stand-in session never reaches Copilot, so the recorded result must not claim a real fix.
const result = "Recording-only result. Copilot did not change this prototype."
const blocked = "Recording-only result. The request needs another pass."

it("resolves Pick & polish notes and requests publication of a local change", async () => {
  let notes: ReturnType<typeof createImprovementNotes> | undefined
  let dispatched: readonly { prompt: string }[] = []

  await recordFlow(
    { id: "canvas-pick-and-polish", title: "Review and fix prototype notes with Pick & polish" },
    async ({ page, url, artifactDirectory, step, pause, click, hover, checkpoint }) => {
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
      const crosshair = preview.locator('[data-replica-canvas-bridge][style*="cursor: crosshair"]')
      const composer = page.getByRole("dialog", { name: "Add improvement note", exact: true })
      const dialog = page.getByRole("dialog", { name: "Improvement", exact: true })
      const field = composer.getByRole("textbox", { name: "What should change?", exact: true })
      const filter = page.getByRole("button", { name: /^Filter improvement notes:/ })
      const selection = page.getByRole("region", { name: "Selected notes", exact: true })
      function card(note: string) {
        return page.getByRole("button", { name: `Open improvement: ${note}`, exact: true })
      }
      async function selectNote(note: string) {
        await hover(card(note))
        await click(page.getByRole("checkbox", { name: `Select note: ${note}`, exact: true }))
      }
      async function show(label: string) {
        await click(filter)
        await click(page.getByRole("menuitemradio", { name: label, exact: true }))
      }
      async function save(note: string) {
        await click(field)
        await field.fill(note)
        await click(composer.getByRole("button", { name: "Save", exact: true }))
        await composer.waitFor({ state: "hidden" })
      }
      async function closeThread() {
        await click(dialog.getByRole("button", { name: "Close improvement", exact: true }))
        await dialog.waitFor({ state: "hidden" })
      }
      async function reportResults(expected: string[], blockedNote?: string) {
        const { activeBatch } = await store.load()
        const batch = await store.batch({ batchId: activeBatch })
        expect(batch.notes.map((note) => note.body).sort()).toEqual([...expected].sort())
        await store.results({
          batchId: batch.id,
          results: batch.notes.map(({ body, localId, revision }) => ({
            localId,
            revision,
            status: body === blockedNote ? "blocked" : "ready",
            message: body === blockedNote ? blocked : result,
          })),
        })
      }
      await expect.poll(() => picker.getAttribute("aria-pressed")).toBe("false")

      await step("Pick the publish button")
      await pause()
      await click(picker)
      await crosshair.waitFor()
      await click(publish)
      await field.waitFor()
      await checkpoint("target-selected", "The publish button is selected for a note")

      await step("Write and save the note", "top")
      await pause()
      await save(body)
      await page.getByRole("button", { name: "Fix 1", exact: true }).waitFor()
      await checkpoint("fix-pill", "Saving a note reveals the floating Fix button")
      await click(picker)
      await expect.poll(() => picker.getAttribute("aria-pressed")).toBe("false")
      await click(page.getByRole("button", { name: "Open improvement notes (1)", exact: true }))
      await card(body).waitFor()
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

      await reportResults([body])
      await page.getByText("Ready to review", { exact: true }).waitFor()
      await step("Review the result")
      await pause()
      await click(card(body))
      await dialog.getByText(result, { exact: true }).waitFor()
      await checkpoint("result", "The note shows the synthetic Copilot result")

      await step("Request a follow-up on the publish note")
      await pause()
      const reply = dialog.getByRole("textbox", { name: "Follow-up", exact: true })
      await click(reply)
      await reply.fill(followUp)
      await click(dialog.getByRole("button", { name: "Add follow-up", exact: true }))
      await dialog.getByText(followUp, { exact: true }).waitFor()
      await checkpoint("follow-up", "The follow-up stays in the original conversation")
      await closeThread()

      await step("Pick two more improvements")
      await pause()
      await click(picker)
      await crosshair.waitFor()
      await click(preview.getByRole("button", { name: "Save draft", exact: true }))
      await save(draftNote)
      await crosshair.waitFor()
      await click(preview.getByText("Migration notes published", { exact: true }))
      await save(migrationNote)
      await page.getByRole("button", { name: "Fix 3", exact: true }).waitFor()
      expect(dispatched).toHaveLength(1)
      await click(picker)
      await click(page.getByRole("button", { name: "Open improvement notes (3)", exact: true }))
      await card(migrationNote).waitFor()

      await step("Select two notes and click Fix selected")
      await pause()
      await selectNote(body)
      await selectNote(draftNote)
      await selection.getByText("2 selected", { exact: true }).waitFor()
      await checkpoint("selected", "The selection bar offers to fix only the two selected notes")
      await click(selection.getByRole("button", { name: "Fix selected (2)", exact: true }))
      await card(draftNote).getByText("In progress", { exact: true }).waitFor()
      expect(dispatched).toHaveLength(2)
      await reportResults([body, draftNote], draftNote)
      await card(draftNote).getByText("Blocked", { exact: true }).waitFor()
      await checkpoint("blocked", "The active list shows a blocked note alongside the other notes")

      await step("Filter to Ready to review")
      await pause()
      await show("Ready to review")
      await card(body).waitFor()
      await card(draftNote).waitFor({ state: "hidden" })
      await card(migrationNote).waitFor({ state: "hidden" })
      await checkpoint("ready", "The Ready to review filter hides blocked and open requests")

      await step("Return to Active notes and retry the blocked note")
      await pause()
      await show("Active notes")
      await selectNote(draftNote)
      await click(
        selection.getByRole("button", { name: "Actions for selected notes", exact: true }),
      )
      await click(page.getByRole("menuitem", { name: "Retry", exact: true }))
      await card(draftNote).getByText("Blocked", { exact: true }).waitFor({ state: "hidden" })
      expect(dispatched).toHaveLength(2)

      await step("Use the floating Fix button for the two open requests", "top")
      await pause()
      await click(picker)
      const fixPill = page.getByRole("button", { name: "Fix 2", exact: true })
      await fixPill.waitFor()
      await click(fixPill)
      await fixPill.waitFor({ state: "hidden" })
      await click(picker)
      await click(page.getByRole("button", { name: "Open improvement notes (3)", exact: true }))
      await card(migrationNote).getByText("In progress", { exact: true }).waitFor()
      expect(dispatched).toHaveLength(3)
      await checkpoint(
        "pill-dispatched",
        "The floating Fix button queues the retry and remaining note",
      )
      await reportResults([draftNote, migrationNote])
      await card(migrationNote).getByText("Ready to review", { exact: true }).waitFor()

      await step("Resolve two selected notes, then resolve the last note")
      await pause()
      await show("Ready to review")
      await selectNote(body)
      await selectNote(draftNote)
      await click(selection.getByRole("button", { name: "Mark as resolved (2)", exact: true }))
      await card(body).waitFor({ state: "hidden" })
      await card(draftNote).waitFor({ state: "hidden" })
      await card(migrationNote).waitFor()
      await checkpoint(
        "resolved-selected",
        "Resolving the selection leaves the unselected note ready",
      )
      await click(page.getByRole("button", { name: "Mark all as resolved", exact: true }))
      await card(migrationNote).waitFor({ state: "hidden" })

      await step("Show the resolved notes")
      await pause()
      await show("Resolved")
      for (const note of [body, draftNote, migrationNote]) {
        await card(note).getByText("Resolved", { exact: true }).waitFor()
      }
      expect((await store.load()).notes.map((note) => note.status)).toEqual([
        "resolved",
        "resolved",
        "resolved",
      ])
      expect(dispatched).toHaveLength(3)
      await checkpoint("resolved", "The Resolved filter shows all three completed notes")

      await step("Delete all resolved notes")
      await pause()
      await click(page.getByRole("button", { name: "Delete all", exact: true }))
      const confirmation = page.getByRole("alertdialog", {
        name: "Delete all resolved improvements?",
        exact: true,
      })
      await confirmation
        .getByText("This permanently deletes 3 resolved improvements.", { exact: true })
        .waitFor()
      await pause()
      await click(confirmation.getByRole("button", { name: "Delete all", exact: true }))
      await confirmation.waitFor({ state: "hidden" })
      await page.getByText("No improvements in this view.", { exact: true }).waitFor()
      expect((await store.load()).notes).toEqual([])
      await checkpoint("deleted", "After Delete all, the Resolved view is empty")

      const path = "release-checklist.md"
      function git(...args: string[]) {
        return execFileSync("git", args, { cwd: artifactDirectory, encoding: "utf8" }).trim()
      }
      const head = git("rev-parse", "HEAD")
      expect(git("remote")).toBe("")
      await appendFile(
        join(artifactDirectory, ".git/info/exclude"),
        "\n/notes/\n/replica-prototype/\n",
      )
      await writeFile(
        join(artifactDirectory, path),
        "# Release checklist\n\nReview release notes.\n",
      )

      await step("Open Publish with the local change")
      await simulateUnpublishedCanvas(page, url)
      await page.reload()
      await click(page.getByRole("button", { name: "Publish", exact: true }))
      const changes = page.getByRole("alertdialog", { name: "Publish uncommitted changes?" })
      await changes.locator("code").filter({ hasText: path }).waitFor()
      await pause()

      await step("Request commit and publish (recording only)", "top")
      const previousRequests = dispatched.length
      const request = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/publish" &&
          response.request().method() === "POST",
      )
      await click(changes.getByRole("button", { name: "Commit changes & publish", exact: true }))
      expect((await request).status()).toBe(202)
      await changes.waitFor({ state: "hidden" })
      expect(dispatched).toHaveLength(previousRequests + 1)
      expect(dispatched[previousRequests]?.prompt).toContain('"mode":"commit-changes"')
      expect(git("rev-parse", "HEAD")).toBe(head)
      expect(git("status", "--short", "--", path)).toBe(`?? ${path}`)
      await checkpoint(
        "publish-requested",
        "The recorder captured one request; nothing was published",
      )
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
