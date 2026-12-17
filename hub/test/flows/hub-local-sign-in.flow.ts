import { it } from "vitest"

import { recordFlow } from "./record-flow"

it("signs in locally and opens a seeded prototype in Hub", async () => {
  await recordFlow(
    { id: "hub-local-sign-in", title: "Sign in to a local Hub and open a prototype" },
    async ({ page, url, step, pause, click, checkpoint }) => {
      await page.goto(url)
      const signIn = page.getByRole("button", { name: "Sign in as local developer", exact: true })
      await signIn.waitFor()
      await checkpoint("signed-out", "Hub offers local developer sign-in")

      await step("Sign in as the local developer")
      await pause()
      await click(signIn)
      await page
        .getByRole("button", { name: "Choose repository. local/validation selected", exact: true })
        .waitFor()
      const welcome = page
        .getByRole("region", { name: "Prototypes", exact: true })
        .getByRole("link", { name: "Welcome", exact: true })
      await welcome.waitFor()
      await checkpoint("repository-gallery", "The seeded local repository shows its prototypes")

      await step("Open the Welcome prototype")
      await pause()
      await click(welcome)
      await page
        .getByTitle("Welcome, Build 1 preview", { exact: true })
        .contentFrame()
        .getByRole("heading", { name: "Welcome prototype", exact: true })
        .waitFor()
      await checkpoint("prototype-preview", "The saved Welcome Build opens in Hub")
    },
  )
})
