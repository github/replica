import { expect, it } from "vitest"

import { recordFlow } from "./record-flow"
import { seedReviewConversation } from "./seed-review-conversation"

it("keeps a reply and resolved Build conversation after leaving and reloading", async () => {
  await recordFlow(
    { id: "review-conversation", title: "Reply to and resolve a Build conversation" },
    async ({ page, url, artifactDirectory, checkpoint, pause, step, click }) => {
      await page.goto(url)
      const signIn = page.getByRole("button", {
        name: "Sign in as local developer",
        exact: true,
      })
      await signIn.waitFor()
      await step("Sign in to Hub")
      await pause()
      await click(signIn)
      await page
        .getByRole("button", { name: "Choose repository. local/validation selected", exact: true })
        .waitFor()
      const gallery = page.getByRole("region", { name: "Prototypes", exact: true })
      await gallery.waitFor()
      const root = "Could the welcome heading help walkers understand where to start their journal?"
      const reply =
        "Agreed. The first step should invite walkers to save a route before adding notes."
      await seedReviewConversation(root, artifactDirectory)
      await step("Open the Welcome prototype")
      await pause()
      await click(gallery.getByRole("link", { name: "Welcome", exact: true }))
      const preview = page.getByTitle("Welcome, Build 1 preview", { exact: true }).contentFrame()
      await preview.getByRole("heading", { name: "Your trail journal", exact: true }).waitFor()
      await pause()
      await step("Open its comments")
      await click(page.getByRole("button", { name: /^Comments,/ }))
      const comments = page.getByRole("complementary", { name: "Comments", exact: true })
      await comments.waitFor()
      await pause()
      await step("Open the review conversation")
      await click(comments.getByRole("button", { name: /Could the welcome heading/ }))
      const conversation = page.getByRole("dialog", { name: "Conversation", exact: true })
      await conversation.getByText(root, { exact: true }).waitFor()
      const input = conversation.getByRole("textbox", { name: "Reply", exact: true })
      await pause()
      await step("Write a reply")
      await click(input)
      await input.pressSequentially(reply, { delay: 32 })
      await checkpoint("reply-draft", "Reply to the conversation pinned to Welcome Build 1")
      await step("Send the reply")
      await click(conversation.getByRole("button", { name: "Reply", exact: true }))
      await conversation.getByText(reply, { exact: true }).waitFor()
      await expect.poll(() => input.inputValue()).toBe("")
      await pause()
      await checkpoint("reply-saved", "The new reply is saved in the conversation")

      const resolve = conversation.getByRole("button", { name: "Resolve", exact: true })
      await step("Resolve the conversation")
      await click(resolve)
      const reopen = conversation.getByRole("button", { name: "Reopen", exact: true })
      await expect.poll(() => reopen.isEnabled()).toBe(true)
      expect(await input.count()).toBe(0)
      await conversation.getByText(/Resolved by Local developer/).waitFor()
      await checkpoint(
        "conversation-resolved",
        "The conversation is resolved and replies are closed",
      )

      const close = conversation.getByRole("button", { name: "Back to comments", exact: true })
      await step("Leave the prototype")
      await click(close)
      await conversation.waitFor({ state: "hidden" })
      await pause()
      await click(page.getByRole("link", { name: "Prototypes", exact: true }))
      await gallery.waitFor()
      await pause()
      await step("Reload to check what was saved")
      await page.reload()
      await gallery.waitFor()
      await step("Open the Welcome prototype again")
      await click(gallery.getByRole("link", { name: "Welcome", exact: true }))
      await preview.getByRole("heading", { name: "Your trail journal", exact: true }).waitFor()
      await pause()
      await step("Open its comments")
      await click(page.getByRole("button", { name: /^Comments,/ }))
      await comments.waitFor()
      await pause()
      await step("Show resolved comments")
      await click(comments.getByRole("button", { name: "Filters", exact: true }))
      const showResolved = comments.getByRole("switch", { name: "Show resolved", exact: true })
      await showResolved.waitFor()
      await pause()
      await click(showResolved)
      await expect.poll(() => showResolved.isChecked()).toBe(true)
      await pause()
      await step("Open the resolved conversation")
      await click(comments.getByRole("button", { name: /Could the welcome heading/ }))
      await conversation.getByText(root, { exact: true }).waitFor()
      await conversation.getByText(reply, { exact: true }).waitFor()
      await expect.poll(() => reopen.isEnabled()).toBe(true)
      expect(await conversation.getByRole("button", { name: "Resolve", exact: true }).count()).toBe(
        0,
      )
      expect(await input.count()).toBe(0)
      await conversation.getByText(/Resolved by Local developer/).waitFor()
      await pause()
      await step("The reply and resolution were saved")
      await checkpoint(
        "resolution-persisted",
        "The reply and resolution survive leaving and reloading",
      )
      await click(close)
      await conversation.waitFor({ state: "hidden" })
      await preview.getByRole("heading", { name: "Your trail journal", exact: true }).waitFor()
    },
  )
})
