import { expect, it } from "vitest"

import { recordFlow } from "./record-flow"

const feedback = "Make the greeting larger."
const response = "Done in the next Build."

it("comments on a prototype, replies and resolves the thread", async () => {
  await recordFlow(
    { id: "review-prototype-feedback", title: "Review a prototype" },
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
      await checkpoint("prototype", "The Welcome Build is ready for review")

      await step("Comment on the heading")
      await pause()
      await click(actions)
      await click(page.getByRole("menuitem", { name: /^Add a comment/ }))
      await click(heading)
      const comment = page.getByRole("textbox", { name: "Comment", exact: true })
      await comment.fill(feedback)
      await click(page.getByRole("button", { name: "Comment", exact: true }))
      await page.getByText(feedback, { exact: true }).first().waitFor()
      await checkpoint("commented", "The comment is saved on the Build")

      await step("Reply to the comment")
      await pause()
      const reply = page.getByRole("textbox", { name: "Reply", exact: true })
      if (!(await reply.isVisible())) {
        await click(page.getByText(feedback, { exact: true }).first())
      }
      await reply.fill(response)
      await click(page.getByRole("button", { name: "Reply", exact: true }))
      await page.getByText(response, { exact: true }).first().waitFor()
      await checkpoint("replied", "The reply appears in the thread")

      await step("Resolve the thread")
      await pause()
      const resolve = page.getByRole("button", { name: "Resolve", exact: true })
      await expect.poll(() => resolve.isEnabled()).toBe(true)
      await click(resolve)
      await page
        .getByText(/^Resolved by /)
        .first()
        .waitFor()
      await checkpoint("resolved", "The thread is resolved")
    },
  )
})
