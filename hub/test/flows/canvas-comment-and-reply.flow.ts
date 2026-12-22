import type { Locator } from "playwright"
import { chromium } from "playwright"
import { expect, it } from "vitest"

import { REVIEW_COMMENT_MUTATION_SCHEMA } from "@utils/review-comment/schemas"

import { withLocalCanvasHub } from "../with-local-canvas-hub"
import { pairLocalCanvas } from "../with-local-canvas-hub/pair-local-canvas"
import { recordFlow } from "./record-flow"

const name = "Release planner"
const headingName = "Upcoming releases"
const prototypeHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>${name}</title>
    <style>
      body { margin: 0; color: #24292f; font: 16px/1.5 system-ui, sans-serif; }
      main { box-sizing: border-box; max-width: 42rem; margin: 4rem auto; padding: 2rem; }
      h1 { margin: 0; }
      li + li { margin-top: 0.75rem; }
    </style>
  </head>
  <body>
    <main>
      <h1>${headingName}</h1>
      <p>Track the next releases and their target dates.</p>
      <ul>
        <li>December 14 — Search filters</li>
        <li>January 11 — Release notifications</li>
      </ul>
    </main>
  </body>
</html>`

it("comments and replies on a published Build from the packaged canvas", async () => {
  await recordFlow(
    { id: "canvas-comment-and-reply", title: "Review a prototype in the canvas" },
    async ({ page, url, step, pause, click, checkpoint }) => {
      const feedback = "Could we show the release owner next to each date?"
      const response = "Yes. I'll add the owner beside each date."
      const secondComment = "Can we call out changes to saved searches?"
      const editedComment = "Can we call out changes to saved searches in the release notes?"
      await page.goto(url)
      const preview = page.getByTitle(`${name} prototype`, { exact: true }).contentFrame()
      const heading = preview.getByRole("heading", { name: headingName, exact: true })
      await heading.waitFor()
      await page.getByRole("button", { name: "Comments, 0", exact: true }).waitFor()

      const composer = page.getByRole("dialog", { name: "New comment", exact: true })
      const conversation = page.getByRole("dialog", { name: "Conversation", exact: true })
      const back = conversation.getByRole("button", { name: "Back to comments", exact: true })
      async function draftComment(target: Locator, body: string) {
        await click(page.getByRole("button", { name: "Add a comment", exact: true }))
        const selectComment = page.getByRole("menuitem", { name: "Add a comment", exact: true })
        await expect.poll(() => selectComment.isEnabled()).toBe(true)
        await click(selectComment)
        await preview.locator('[data-replica-canvas-bridge][style*="cursor: crosshair"]').waitFor()
        await click(target)
        await composer.getByRole("textbox", { name: "Comment", exact: true }).fill(body)
      }

      await step("Select the heading to leave a comment")
      await pause()
      await draftComment(heading, feedback)
      await checkpoint("element-selected", "The selected heading has a new comment draft")

      await step("Post the comment on the published Build")
      await pause()
      const [result] = await Promise.all([
        page.waitForResponse(
          (result) =>
            new URL(result.url()).pathname === "/api/hub/comments" &&
            result.request().method() === "POST",
        ),
        click(composer.getByRole("button", { name: "Comment", exact: true })),
      ])
      expect(result.ok()).toBe(true)
      const { comments: saved } = REVIEW_COMMENT_MUTATION_SCHEMA.parse(await result.json())
      const root = saved.find((comment) => comment.kind === "root")
      expect(root).toMatchObject({ body: feedback, buildNumber: 1, anchor: { kind: "element" } })
      expect(
        root?.anchor.kind === "element" &&
          (await heading.evaluate(
            (element, selector) => element.matches(selector),
            root.anchor.selector,
          )),
      ).toBe(true)
      const comments = page.getByRole("button", { name: /^Comments, 1(?:, Unread)?$/ })
      await conversation.getByText(feedback, { exact: true }).waitFor()
      await comments.waitFor()

      await step("Open the saved thread from Comments")
      await pause()
      await click(back)
      await conversation.waitFor({ state: "hidden" })
      await click(comments)
      const sidebar = page.getByRole("complementary", { name: "Comments", exact: true })
      const thread = sidebar.getByRole("article")
      await expect.poll(() => thread.count()).toBe(1)
      await click(thread.getByRole("button").filter({ hasText: feedback }))
      await conversation.getByText(feedback, { exact: true }).waitFor()
      await checkpoint("thread-open", "Comments shows one saved thread on the Build")

      await step("Reply to the same thread")
      await pause()
      await conversation.getByRole("textbox", { name: "Reply", exact: true }).fill(response)
      await click(conversation.getByRole("button", { name: "Reply", exact: true }))
      await conversation.getByText(response, { exact: true }).waitFor()
      await conversation.getByText(feedback, { exact: true }).waitFor()
      await expect.poll(() => conversation.getByRole("article").count()).toBe(2)
      await expect.poll(() => thread.count()).toBe(1)
      await thread.getByText("1 reply", { exact: true }).waitFor()
      await comments.waitFor()
      await checkpoint("replied", "The original comment and reply are in one thread")

      await step("React to the original comment with a heart")
      const original = conversation.getByRole("article").filter({ hasText: feedback })
      await click(original.getByRole("button", { name: "Add reaction", exact: true }))
      await click(page.getByRole("menuitem", { name: "Heart", exact: true }))
      const heart = original.getByRole("button", { name: "Heart, 1 reaction", exact: true })
      await expect.poll(() => heart.getAttribute("aria-busy")).toBe("false")
      await checkpoint("reacted", "The original comment shows one heart reaction")
      await click(back)
      await click(sidebar.getByRole("button", { name: "Close comments", exact: true }))

      await step("Post a second comment on a release")
      await draftComment(
        preview.getByText("December 14 — Search filters", { exact: true }),
        secondComment,
      )
      await click(composer.getByRole("button", { name: "Comment", exact: true }))
      await conversation.getByText(secondComment, { exact: true }).waitFor()
      const twoComments = page.getByRole("button", { name: /^Comments, 2(?:, Unread)?$/ })
      await twoComments.waitFor()

      await step("Edit the second comment")
      const actions = conversation.getByRole("button", {
        name: "Actions for comment by @local-developer",
        exact: true,
      })
      await click(actions)
      await click(page.getByRole("menuitem", { name: "Edit", exact: true }))
      await conversation
        .getByRole("textbox", { name: "Edit comment", exact: true })
        .fill(editedComment)
      await click(conversation.getByRole("button", { name: "Save", exact: true }))
      await conversation.getByText(editedComment, { exact: true }).waitFor()
      await click(back)
      await click(twoComments)
      await expect.poll(() => thread.count()).toBe(2)
      await checkpoint("two-threads", "Both separate review threads are listed")

      await step("Filter the sidebar to the saved searches thread")
      const search = sidebar.getByRole("searchbox", { name: "Search comments", exact: true })
      await click(search)
      await search.fill("saved searches")
      const matching = thread.filter({ hasText: editedComment })
      await matching.waitFor()
      await expect.poll(() => thread.count()).toBe(1)
      await checkpoint("filtered", "Only the matching thread appears in the sidebar")
      await search.clear()
      await expect.poll(() => thread.count()).toBe(2)

      await step("Resolve the second thread, then show and reopen it")
      await click(matching.getByRole("button").filter({ hasText: editedComment }))
      await click(conversation.getByRole("button", { name: "Resolve", exact: true }))
      await conversation.getByRole("button", { name: "Reopen", exact: true }).waitFor()
      await click(back)
      await matching.waitFor({ state: "hidden" })
      await click(sidebar.getByRole("button", { name: "Filters", exact: true }))
      await click(sidebar.getByRole("button", { name: "Show resolved", exact: true }))
      await matching.getByText("Resolved", { exact: true }).waitFor()
      await checkpoint("resolved-filter", "The filter restores the resolved thread")
      await click(matching.getByRole("button").filter({ hasText: editedComment }))
      await click(conversation.getByRole("button", { name: "Reopen", exact: true }))
      await conversation.getByRole("button", { name: "Resolve", exact: true }).waitFor()

      await step("Delete the second comment")
      await click(actions)
      await click(page.getByRole("menuitem", { name: "Delete", exact: true }))
      await conversation.waitFor({ state: "hidden" })
      await thread.getByText(feedback, { exact: true }).waitFor()
      await thread.getByText("1 reply", { exact: true }).waitFor()
      await comments.waitFor()
      const deleted = sidebar.getByRole("article", { name: "Thread deleted", exact: true })
      await deleted.getByText("Only visible to you", { exact: true }).waitFor()
      await deleted.getByRole("button", { name: "Undo", exact: true }).waitFor()
      await checkpoint("deleted", "The author can still see and undo the deleted thread")

      await step("Restore the second comment")
      await click(deleted.getByRole("button", { name: "Undo", exact: true }))
      await deleted.waitFor({ state: "detached" })
      await matching.getByRole("button").filter({ hasText: editedComment }).waitFor()
      await twoComments.waitFor()
      await checkpoint("restored", "Undo restores the second thread")
    },
    (record) =>
      withLocalCanvasHub({ name, prototypeHtml }, async (fixture) => {
        const browser = await chromium.launch()
        try {
          await pairLocalCanvas(await browser.newPage(), fixture.url)
        } finally {
          await browser.close()
        }
        await record(fixture)
      }),
  )
})
