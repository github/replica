import { expect, it } from "vitest"

import { recordFlow } from "./record-flow"

const feedback = "Make the greeting larger."
const edited = "Make the greeting larger and bold."
const reply = "Should it match the heading?"

it("reacts to, edits, deletes, restores, finds and reopens review comments", async () => {
  await recordFlow(
    { id: "review-comment-actions", title: "Manage review comments" },
    async ({ page, url, step, pause, click, checkpoint }) => {
      await page.goto(url)
      await click(page.getByRole("button", { name: "Sign in as local developer", exact: true }))
      await click(
        page
          .getByRole("region", { name: "Prototypes", exact: true })
          .getByRole("link", { name: "Welcome", exact: true }),
      )
      const preview = page.getByTitle("Welcome, Build 1 preview", { exact: true }).contentFrame()
      const heading = preview.getByRole("heading", { name: "Welcome prototype", exact: true })
      await heading.waitFor()
      const actions = page.getByRole("button", { name: "Comment actions", exact: true })
      await expect.poll(() => actions.isEnabled()).toBe(true)
      await click(actions)
      await click(page.getByRole("menuitem", { name: /^Add a comment/ }))
      await click(heading)
      await page.getByRole("textbox", { name: "Comment", exact: true }).fill(feedback)
      await click(page.getByRole("button", { name: "Comment", exact: true }))
      const thread = page.getByRole("dialog", { name: "Conversation" })
      await thread.getByText(feedback, { exact: true }).waitFor()
      await checkpoint("commented", "A comment is open on the heading")

      await step("React with a heart")
      await pause()
      await click(thread.getByRole("button", { name: "Add reaction", exact: true }).first())
      await click(page.getByRole("menuitem", { name: "Heart" }))
      await thread.getByRole("button", { name: "Heart, 1 reaction", exact: true }).waitFor()
      await checkpoint("reacted", "The comment shows one heart reaction")

      await step("Edit the comment")
      await pause()
      const commentActions = thread.getByRole("button", {
        name: "Actions for comment by @local-developer",
        exact: true,
      })
      await click(commentActions.first())
      await click(page.getByRole("menuitem", { name: "Edit", exact: true }))
      const editor = thread.getByRole("textbox", { name: "Edit comment", exact: true })
      await editor.fill(edited)
      await click(thread.getByRole("button", { name: "Save", exact: true }))
      await thread.getByText(edited, { exact: true }).waitFor()
      await thread.getByText("Edited", { exact: true }).first().waitFor()
      await checkpoint("edited", "The edited comment is marked as edited")

      await step("Reply, then delete the reply")
      await pause()
      await thread.getByRole("textbox", { name: "Reply", exact: true }).fill(reply)
      const send = thread.getByRole("button", { name: "Reply", exact: true })
      await expect.poll(() => send.isEnabled()).toBe(true)
      await click(send)
      await thread.getByText(reply, { exact: true }).waitFor()
      await expect.poll(() => commentActions.count()).toBe(2)
      await expect.poll(() => commentActions.last().isEnabled()).toBe(true)
      await click(commentActions.last())
      await click(page.getByRole("menuitem", { name: "Delete", exact: true }))
      const undo = thread.getByRole("button", { name: "Undo deleting comment by @local-developer" })
      const privateLabel = thread.getByText("Only visible to you", { exact: true })
      await undo.waitFor()
      await privateLabel.waitFor()
      await thread.getByText(reply, { exact: true }).waitFor()
      await checkpoint("reply-deleted", "The deleted reply and Undo are visible to the author")

      await step("Undo deleting the reply")
      await pause()
      await click(undo)
      await privateLabel.waitFor({ state: "detached" })
      await expect.poll(() => commentActions.count()).toBe(2)
      await thread.getByText(reply, { exact: true }).waitFor()
      await checkpoint("reply-restored", "The author restores the reply")

      await step("Resolve the thread")
      await pause()
      await click(thread.getByRole("button", { name: "Resolve", exact: true }))
      await thread.getByText(/^Resolved by /).waitFor()
      await checkpoint("resolved", "The thread is resolved")

      await step("Find the resolved thread in the comments sidebar")
      await pause()
      await click(page.getByRole("button", { name: /^Comments, \d+/ }))
      const sidebar = page.getByRole("complementary", { name: "Comments", exact: true })
      await sidebar.getByText("No comments match these filters.", { exact: true }).waitFor()
      await click(sidebar.getByRole("button", { name: "Filters", exact: true }))
      await click(sidebar.getByRole("button", { name: "Show resolved", exact: true }))
      const search = sidebar.getByRole("searchbox", { name: "Search comments", exact: true })
      await click(search)
      await search.fill("bold")
      const result = sidebar.getByText(edited, { exact: true })
      await result.waitFor()
      await checkpoint("sidebar", "Searching the sidebar finds the resolved thread")

      await step("Reopen the thread")
      await pause()
      await click(result)
      const reopen = page.getByRole("button", { name: "Reopen", exact: true })
      await click(reopen)
      await page.getByRole("button", { name: "Resolve", exact: true }).waitFor()
      await checkpoint("reopened", "The thread is open for replies again")
    },
  )
})
