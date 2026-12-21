import type { Page } from "playwright"
import { expect, it } from "vitest"

import { recordFlow } from "./record-flow"

const visitor = "Mona"
const label = "Visitor preview"

it("shares a prototype with its current options, then deletes the link", async () => {
  await recordFlow(
    { id: "share-prototype-link", title: "Share a prototype with its options and delete the link" },
    async ({ page, url, step, pause, click, checkpoint }) => {
      await page.goto(url)
      await click(page.getByRole("button", { name: "Sign in as local developer", exact: true }))
      await page
        .getByRole("button", { name: "Choose repository. local/validation selected", exact: true })
        .waitFor()

      await step("Enable public sharing")
      await pause()
      await page.goto(new URL("/settings/sharing", url).href)
      await click(
        page.getByRole("checkbox", {
          name: "I understand and confirm this deployment-wide change.",
          exact: true,
        }),
      )
      await click(page.getByRole("button", { name: "Enable public sharing", exact: true }))
      await page.getByRole("heading", { name: "Public sharing is enabled", exact: true }).waitFor()
      await checkpoint("sharing-enabled", "Public sharing is enabled for this Hub")

      await step("Change the visitor name option")
      await pause()
      await page.goto(url)
      await click(
        page
          .getByRole("region", { name: "Prototypes", exact: true })
          .getByRole("link", { name: "Welcome", exact: true }),
      )
      const preview = page.getByTitle("Welcome, Build 1 preview", { exact: true }).contentFrame()
      await preview.getByRole("heading", { name: "Welcome prototype", exact: true }).waitFor()
      await click(page.getByRole("button", { name: "Options", exact: true }))
      const option = page.getByRole("textbox", { name: "Visitor name", exact: true })
      await click(option)
      await option.fill(visitor)
      await expect
        .poll(() =>
          preview.getByRole("textbox", { name: "Visitor name", exact: true }).inputValue(),
        )
        .toBe(visitor)
      await checkpoint("option", "The prototype greets the chosen visitor")

      await step("Create a share link with the current options")
      await pause()
      await click(page.getByRole("button", { name: "More actions", exact: true }))
      await click(page.getByRole("menuitem", { name: "Share links", exact: true }))
      const include = page.getByRole("checkbox", {
        name: "Include current option settings",
        exact: true,
      })
      await include.waitFor()
      if (!(await include.isChecked())) await click(include)
      await page.getByRole("textbox", { name: "Label", exact: true }).fill(label)
      await click(page.getByRole("button", { name: "Create share link", exact: true }))
      const open = page
        .getByRole("listitem")
        .filter({ has: page.getByRole("heading", { name: label, exact: true }) })
        .getByRole("link", { name: "Open", exact: true })
      await open.waitFor()
      const shareUrl = new URL((await open.getAttribute("href")) ?? "", url).href
      const shareLinksUrl = page.url()
      await checkpoint("link", "The share link is ready")

      async function verifyAsGuest(verify: (visitorPage: Page) => Promise<void>) {
        const browser = page.context().browser()
        if (!browser) throw new Error("A browser is required to verify the share link as a guest.")
        const visitorPage = await browser.newPage()
        try {
          await visitorPage.goto(shareUrl)
          await verify(visitorPage)
        } finally {
          await visitorPage.close()
        }
      }
      async function verifySharedOption(target: Page) {
        const shared = target.getByTitle("Welcome · Build 1", { exact: true }).contentFrame()
        await shared.getByRole("heading", { name: "Welcome prototype", exact: true }).waitFor()
        await expect
          .poll(() =>
            shared.getByRole("textbox", { name: "Visitor name", exact: true }).inputValue(),
          )
          .toBe(visitor)
      }
      async function verifyRevoked(target: Page) {
        await target.getByRole("heading", { name: "This link was revoked", exact: true }).waitFor()
        expect(await target.getByTitle("Welcome · Build 1", { exact: true }).count()).toBe(0)
      }

      await verifyAsGuest(verifySharedOption)
      await step("Open the public share link")
      await pause()
      await page.goto(shareUrl)
      await verifySharedOption(page)
      await checkpoint("shared", "The public page shows the shared option")

      await step("Return to Share links and delete the link")
      await pause()
      await page.goto(shareLinksUrl)
      const item = page
        .getByRole("listitem")
        .filter({ has: page.getByRole("heading", { name: label, exact: true }) })
      await click(item.getByRole("button", { name: "Delete link", exact: true }))
      const confirmation = page.getByRole("alertdialog", {
        name: `Delete “${label}”?`,
        exact: true,
      })
      await confirmation.waitFor()
      // Primer Dialog's scroll-driven animation never finishes, so checkpoints cannot run while it is open.
      await pause()
      await click(confirmation.getByRole("button", { name: "Delete link", exact: true }))
      await confirmation.waitFor({ state: "hidden" })
      await expect.poll(() => item.count()).toBe(0)
      await checkpoint("deleted", "The share link is no longer listed")

      await verifyAsGuest(verifyRevoked)
      await step("Open the deleted share link")
      await pause()
      await page.goto(shareUrl)
      await verifyRevoked(page)
      await checkpoint("revoked", "The saved public URL shows that the link was revoked")
    },
  )
})
