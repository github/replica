import { expect, it } from "vitest"

import { REVIEW_COMMENT_MUTATION_SCHEMA } from "../../client/utils/review-comment/schemas"
import { withLocalCanvasHub } from "../with-local-canvas-hub"
import { pairLocalCanvas } from "../with-local-canvas-hub/pair-local-canvas"
import { recordFlow } from "./record-flow"

const name = "Release planner"
const heading = "Release checklist"
const feedback = "Add an owner for each release task."
const prototypeHtml = `<!doctype html>
<html lang="en">
  <meta charset="utf-8">
  <title>${name}</title>
  <style>
    body { font: 16px/1.5 system-ui, sans-serif; color: #24292f; }
    main { max-width: 40rem; margin: 4rem auto; padding: 1.5rem; }
  </style>
  <main>
    <h1>${heading}</h1>
    <ul>
      <li>Confirm the release scope</li>
      <li>Review the release notes</li>
      <li>Schedule the rollout</li>
    </ul>
  </main>
</html>`

it("pairs the packaged canvas and opens its saved Build thread in Hub", async () => {
  await recordFlow(
    { id: "canvas-review-in-hub", title: "Review a local prototype from the canvas" },
    async ({ page, context, url, step, pause, click, checkpoint }) => {
      await context.route("**/*", (route) => {
        const { protocol, hostname } = new URL(route.request().url())
        return protocol === "http:" &&
          (hostname === "127.0.0.1" || hostname === "localhost" || hostname.endsWith(".localhost"))
          ? route.continue()
          : route.abort()
      })
      await pairLocalCanvas(page, url, { step, pause, click, checkpoint })
      await step("Comment on the checklist from the canvas")
      const hub = page.getByRole("complementary", { name: "Hub", exact: true })
      await click(page.getByRole("button", { name: "Hub", exact: true }))
      const buildLink = hub.getByRole("link", { name: "Build #1", exact: true })
      await buildLink.waitFor()
      const buildUrl = await buildLink.getAttribute("href")
      if (!buildUrl) throw new Error("The connected canvas did not link to the Hub Build.")
      await click(hub.getByRole("button", { name: "Close Hub", exact: true }))
      const comments = page.getByRole("group", { name: "Comments", exact: true })
      await click(comments.getByRole("button", { name: "Add a comment", exact: true }))
      await click(page.getByRole("menuitem", { name: /^Add a comment/ }))
      const preview = page.getByTitle(`${name} prototype`, { exact: true }).contentFrame()
      await click(preview.getByRole("heading", { name: heading, exact: true }))
      const composer = page.getByRole("dialog", { name: "New comment", exact: true })
      await composer.getByRole("textbox", { name: "Comment", exact: true }).fill(feedback)
      const saved = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/hub/comments" &&
          response.request().method() === "POST",
      )
      await click(composer.getByRole("button", { name: "Comment", exact: true }))
      const response = await saved
      expect(response.status()).toBe(201)
      const {
        comments: [comment],
      } = REVIEW_COMMENT_MUTATION_SCHEMA.parse(await response.json())
      if (!comment) throw new Error("The canvas did not return the saved review comment.")
      expect(comment).toMatchObject({
        kind: "root",
        body: feedback,
        buildNumber: 1,
        anchor: { kind: "element", tagName: "h1", route: { pathname: "/" } },
      })
      const conversation = page.getByRole("dialog", { name: "Conversation", exact: true })
      await conversation.getByText(feedback, { exact: true }).waitFor()
      await checkpoint("canvas-comment", "The comment appears in the canvas")

      await step("Open the same thread on Build 1 in Hub")
      await page.goto(buildUrl)
      await page
        .getByTitle(`${name}, Build 1 preview`, { exact: true })
        .contentFrame()
        .getByRole("heading", { name: heading, exact: true })
        .waitFor()
      const marker = page.getByRole("button", { name: /^(?:Unread thread|Thread) started by / })
      await marker.waitFor()
      expect(await marker.getAttribute("data-review-thread-id")).toBe(String(comment.id))
      await click(marker)
      await conversation.getByText(feedback, { exact: true }).waitFor()
      await checkpoint("hub-thread", "Hub opens the same saved thread on Build 1")
    },
    (record) => withLocalCanvasHub({ name, prototypeHtml }, record),
  )
})
