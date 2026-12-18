import { expect, it } from "vitest"

import { recordFlow } from "./record-flow"

const visitor = "Mona"
const label = "Visitor preview"

it("shares a prototype with its current options", async () => {
  await recordFlow(
    { id: "share-prototype-link", title: "Share a prototype with its options" },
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
      await click(
        page
          .getByRole("menuitem", { name: "Share links", exact: true })
          .getByRole("link", { name: "Share links", exact: true }),
      )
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
      await checkpoint("link", "The share link is ready")

      await step("Sign out and open the share link")
      await pause()
      await click(page.getByRole("button", { name: /^Account menu for / }))
      await click(page.getByRole("menuitem", { name: "Sign out", exact: true }))
      await page.getByRole("button", { name: "Sign in as local developer", exact: true }).waitFor()
      await page.goto(shareUrl)
      const shared = page.getByTitle("Welcome · Build 1", { exact: true }).contentFrame()
      await shared.getByRole("heading", { name: "Welcome prototype", exact: true }).waitFor()
      await expect
        .poll(() => shared.getByRole("textbox", { name: "Visitor name", exact: true }).inputValue())
        .toBe(visitor)
      await checkpoint("shared", "The signed-out page shows the shared option")
    },
  )
})
