import { expect, it } from "vitest"

import { recordFlow } from "./record-flow"

it("copies a usable prototype brief with the keyboard-selected template", async () => {
  await recordFlow(
    { id: "create-prototype", title: "Create a prototype from a template" },
    async ({ page, context, url, checkpoint, pause, step, press, click }) => {
      await page.goto(url)
      const signIn = page.getByRole("button", {
        name: "Sign in as local developer",
        exact: true,
      })
      await signIn.waitFor()
      await step("Sign in to Hub")
      await pause()
      await click(signIn)
      const create = page
        .getByRole("navigation", { name: "Repository navigation", exact: true })
        .getByRole("link", { name: "Create", exact: true })
      await create.waitFor()
      await step("Open the creation form")
      await pause()
      await click(create)

      const brief = page.getByRole("textbox", { name: "What should we create?", exact: true })
      const copy = page.getByRole("button", { name: "Copy prompt", exact: true })
      await brief.waitFor()
      expect(await copy.isDisabled()).toBe(true)
      const createUrl = page.url()
      const template = page.getByRole("button", { name: "Template: Default", exact: true })
      await step("Choose Field notes with the keyboard")
      await pause()
      await click(template)
      await press("ArrowDown")
      const fieldNotes = page.getByRole("option", {
        name: "Field notes /field-notes/",
        exact: true,
      })
      await expect
        .poll(() => fieldNotes.evaluate((element) => element === document.activeElement))
        .toBe(true)
      await checkpoint("choose-template", "Choose Field notes with the keyboard")
      await press("Enter")

      const selected = page.getByRole("button", { name: "Template: Field notes", exact: true })
      await expect
        .poll(() => selected.evaluate((element) => element === document.activeElement))
        .toBe(true)
      expect(await page.getByRole("listbox").count()).toBe(0)
      const description =
        "Create a trail journal for weekend walkers. Let people save a route, add field notes, " +
        "and find their recent walks before planning the next outing."
      await brief.fill(description)
      await expect.poll(() => copy.isEnabled()).toBe(true)
      await checkpoint("brief-ready", "Field notes selected and the trail journal brief ready")
      await step("Copy the prompt")
      await pause()
      await click(copy)

      await page.getByText("Copied prompt", { exact: true }).waitFor()
      const prompt = await page.evaluate(() => navigator.clipboard.readText())
      expect(prompt).toContain(description)
      expect(prompt).toContain(JSON.stringify({ route: encodeURIComponent("/field-notes/") }))
      expect(prompt).toContain("startPage")
      expect(await brief.inputValue()).toBe(description)
      expect(page.url()).toBe(createUrl)
      expect(context.pages()).toHaveLength(1)
      expect(await page.getByRole("link", { name: "Open Copilot App", exact: true }).count()).toBe(
        0,
      )
      await checkpoint("prompt-copied", "The selected-template prompt is copied to the clipboard")
    },
  )
})
