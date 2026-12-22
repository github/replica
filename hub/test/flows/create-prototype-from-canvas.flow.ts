import { expect, it } from "vitest"

import { withLocalCanvasHub } from "../with-local-canvas-hub"
import { pairLocalCanvas } from "../with-local-canvas-hub/pair-local-canvas"
import { recordFlow } from "./record-flow"

const brief = "Add a release calendar to the planning workspace."
const audience = "Release managers"
const outcome = "Find upcoming releases and their owners"

it("sends a canvas brief and its details to the recording-only session", async () => {
  let dispatched: readonly { prompt: string }[] = []
  let showCreation: () => Promise<void>
  await recordFlow(
    { id: "create-prototype-from-canvas", title: "Create a prototype from the canvas" },
    async ({ page, url, step, click, pause, checkpoint }) => {
      await pairLocalCanvas(
        page,
        url,
        { step, pause, click, checkpoint },
        {
          approvalInSeparateTab: true,
        },
      )
      await showCreation()
      await page.goto(url)
      const description = page.getByRole("textbox", { name: "What should we create?", exact: true })
      await step("Write a prototype brief")
      await click(description)
      await description.fill(brief)
      await checkpoint("canvas-brief", "The canvas holds the prototype brief")

      await step("Add the audience and intended outcome")
      await click(page.getByRole("button", { name: "Add details", exact: true }))
      const details = page.getByRole("dialog", { name: "Add details (optional)", exact: true })
      await details.getByRole("textbox", { name: "Who is this for?", exact: true }).fill(audience)
      await details
        .getByRole("textbox", { name: "What should someone be able to do?", exact: true })
        .fill(outcome)
      await checkpoint("canvas-details", "The brief includes the audience and intended outcome")
      await click(details.getByRole("button", { name: "Save details", exact: true }))
      await details.waitFor({ state: "hidden" })

      await step("Send the brief to the recording-only session", "top")
      await pause()
      await click(page.getByRole("button", { name: "Create prototype", exact: true }))
      await page.getByText("Brief sent to Copilot in this conversation.", { exact: true }).waitFor()
      expect(dispatched).toHaveLength(1)
      const data = dispatched[0]?.prompt.split("\n\nUSER_DATA_JSON\n\n")[1]?.split("\n\n")[0]
      if (!data) throw new Error("The captured creation request did not include its form data.")
      expect(JSON.parse(data)).toEqual({
        brief,
        details: { change: "", audience, outcome },
        template: { id: "default", route: "%2F" },
      })
      await checkpoint("canvas-request", "The recorder captured the brief; Copilot did not act")
    },
    (record) =>
      withLocalCanvasHub(
        { name: "Release planner", prototypeHtml: "<h1>Release planner</h1>", creationOnly: true },
        (fixture) => {
          dispatched = fixture.dispatched
          showCreation = fixture.showCreation
          return record(fixture)
        },
      ),
  )
})
