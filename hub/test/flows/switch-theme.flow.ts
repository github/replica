import { expect, it } from "vitest"

import { recordFlow } from "./record-flow"

it("switches the Hub theme and keeps the choice after reload", async () => {
  await recordFlow(
    { id: "switch-theme", title: "Switch the Hub theme" },
    async ({ page, url, step, pause, click, checkpoint }) => {
      const repositoryPicker = page.getByRole("button", {
        name: "Choose repository. local/validation selected",
        exact: true,
      })
      const accountMenu = page.getByRole("button", { name: /^Account menu for / })
      const root = page.locator("html")

      await page.goto(url)
      await click(page.getByRole("button", { name: "Sign in as local developer", exact: true }))
      await repositoryPicker.waitFor()

      await step("Choose the Light theme")
      await pause()
      await click(accountMenu)
      await page
        .getByRole("menuitemradio", { name: "System", checked: true, exact: true })
        .waitFor()
      await checkpoint("system-theme-initial", "System is selected by default")
      await click(page.getByRole("menuitemradio", { name: "Light", exact: true }))
      await expect.poll(() => root.getAttribute("data-color-mode")).toBe("light")
      await click(accountMenu)
      await page.getByRole("menuitemradio", { name: "Light", checked: true, exact: true }).waitFor()
      await checkpoint("light-theme", "Light is selected")

      await step("Switch to Dark")
      await pause()
      await click(page.getByRole("menuitemradio", { name: "Dark", exact: true }))
      await expect.poll(() => root.getAttribute("data-color-mode")).toBe("dark")
      await checkpoint("dark-theme", "Hub uses the dark theme")

      await step("Reload Hub")
      await pause()
      await page.reload()
      await repositoryPicker.waitFor()
      await expect.poll(() => root.getAttribute("data-color-mode")).toBe("dark")
      await click(accountMenu)
      await page.getByRole("menuitemradio", { name: "Dark", checked: true, exact: true }).waitFor()
      await checkpoint("dark-theme-restored", "Dark remains selected after reload")

      await step("Return to the system theme")
      await pause()
      await click(page.getByRole("menuitemradio", { name: "System", exact: true }))
      await expect.poll(() => root.getAttribute("data-color-mode")).toBe("light")
      await click(accountMenu)
      await page
        .getByRole("menuitemradio", { name: "System", checked: true, exact: true })
        .waitFor()
      await checkpoint("system-theme", "System is selected and follows this light-mode browser")
    },
  )
})
