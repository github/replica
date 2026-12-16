import { it } from "vitest"

import { withCanvasServer } from "../../script/canvas-browser-harness/index.mjs"
import { recordFlow } from "./record-flow"

const name = "Project planner"

it("opens and closes Options in the packaged canvas", async () => {
  await recordFlow(
    { id: "canvas-controls", title: "Open and close Options in the prototype canvas" },
    async ({ page, url, step, pause, click, checkpoint }) => {
      await page.goto(url)
      const preview = page
        .getByTitle(`${name} prototype`, { exact: true })
        .contentFrame()
        .getByRole("heading", { name, exact: true })
      await preview.waitFor()
      const options = page.getByRole("button", { name: "Options", exact: true })
      const panel = page.getByRole("complementary", { name: "Options", exact: true })
      await options.waitFor()
      await panel.waitFor({ state: "hidden" })

      await step("Open Options")
      await pause()
      await click(options)
      await panel.waitFor()
      await checkpoint("options-open", "Options is open over the prototype preview")

      await step("Close Options")
      await pause()
      await click(options)
      await panel.waitFor({ state: "hidden" })
      await preview.waitFor()
      await checkpoint("options-closed", "The prototype preview remains visible")
    },
    (record) =>
      withCanvasServer(
        {
          name,
          prototypeHtml: `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>${name}</title></head>
  <body><main><h1>${name}</h1><p>Plan your next project.</p></main></body>
</html>`,
        },
        ({ canvas, workspace }) => record({ url: canvas.url, artifactDirectory: workspace }),
      ),
  )
})
