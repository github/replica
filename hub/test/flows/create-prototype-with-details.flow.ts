import { expect, it } from "vitest"

import { recordFlow } from "./record-flow"

const brief = "Add a trail map to the field notes."
const audience = "Hikers planning a weekend trip"
const outcome = "Find the trailhead from a map"

it("writes a prototype brief with details and copies the prompt", async () => {
  await recordFlow(
    { id: "create-prototype-with-details", title: "Create a prototype with details" },
    async ({ page, context, url, step, pause, click, checkpoint }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"], {
        origin: new URL(url).origin,
      })
      await page.goto(url)
      await click(page.getByRole("button", { name: "Sign in as local developer", exact: true }))
      await click(
        page
          .getByRole("navigation", { name: "Repository navigation", exact: true })
          .getByRole("link", { name: "Create", exact: true }),
      )
      const description = page.getByRole("textbox", { name: "What should we create?", exact: true })
      await description.waitFor()
      await checkpoint("create", "Hub asks what to create")

      await step("Choose the Field notes template and write a brief")
      await pause()
      await click(page.getByRole("button", { name: "Template: Default", exact: true }))
      await click(page.getByRole("option", { name: /^Field notes / }))
      await page.getByRole("button", { name: "Template: Field notes", exact: true }).waitFor()
      await click(description)
      await description.fill(brief)
      await checkpoint("brief", "The template and brief are ready")

      await step("Add details")
      await pause()
      await click(page.getByRole("button", { name: "Add details", exact: true }))
      const details = page.getByRole("dialog", { name: "Add details (optional)", exact: true })
      await details.getByRole("textbox", { name: "Who is this for?", exact: true }).fill(audience)
      await details
        .getByRole("textbox", { name: "What should someone be able to do?", exact: true })
        .fill(outcome)
      await checkpoint("details", "The details describe the audience and outcome")
      await click(details.getByRole("button", { name: "Done", exact: true }))
      await details.waitFor({ state: "hidden" })

      await step("Copy the prompt")
      await pause()
      await click(page.getByRole("button", { name: "Copy prompt", exact: true }))
      await page.getByText("Copied prompt", { exact: true }).first().waitFor()
      const prompt = await page.evaluate(() => navigator.clipboard.readText())
      expect(prompt).toContain(brief)
      expect(prompt).toContain(`Who is this for?\n${audience}`)
      expect(prompt).toContain(`What should someone be able to do?\n${outcome}`)
      expect(prompt).toContain("%2Ffield-notes%2F")
      await checkpoint("copied", "The copied prompt includes the brief, details and template")
    },
  )
})
