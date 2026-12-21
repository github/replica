import { it } from "vitest"

import { recordFlow } from "./record-flow"

it("keeps Welcome out of the sidebar after reload without blocking the page", async () => {
  await recordFlow(
    { id: "dismiss-welcome", title: "Dismiss Welcome" },
    async ({ page, url, step, pause, click, checkpoint }) => {
      await page.goto(url)
      await click(page.getByRole("button", { name: "Sign in as local developer", exact: true }))

      const navigation = page.getByRole("navigation", {
        name: "Repository navigation",
        exact: true,
      })
      const welcome = navigation.getByRole("link", { name: "Welcome", exact: true })
      const heading = page.getByRole("heading", {
        name: "Getting started with Replica",
        exact: true,
      })
      await welcome.waitFor()
      await step("Open Welcome from the sidebar")
      await pause()
      await click(welcome)
      await heading.waitFor()
      await checkpoint("welcome-page", "Welcome is available from the sidebar")

      const hide = page.getByRole("button", { name: "Hide welcome", exact: true })
      const hidden = page.getByText(
        "Welcome is hidden from your sidebar. You can still visit /welcome.",
        { exact: true },
      )
      await step("Hide Welcome from the sidebar")
      await pause()
      await click(hide)
      await hidden.waitFor()
      await welcome.waitFor({ state: "hidden" })
      await checkpoint("welcome-hidden", "Welcome is no longer in the sidebar")

      await step("Reload the Welcome page")
      await pause()
      await page.reload({ waitUntil: "domcontentloaded" })
      await heading.waitFor()
      await hidden.waitFor()
      await welcome.waitFor({ state: "hidden" })
      await hide.waitFor({ state: "hidden" })
      await checkpoint(
        "welcome-hidden-after-reload",
        "The page still opens, but its link stays hidden",
      )
    },
  )
})
