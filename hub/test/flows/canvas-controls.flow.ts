import { expect, it } from "vitest"

import { withCanvasServer } from "../../script/canvas-browser-harness/index.mjs"
import { recordFlow } from "./record-flow"

const name = "Project planner"
const updatedName = "Quarterly roadmap"
const controls = {
  version: 1,
  scope: "planner",
  controls: [
    {
      id: "project-name",
      label: "Project name",
      type: "text",
      default: name,
      binding: { type: "field", selector: "#project-name" },
    },
  ],
}

it("updates a prototype option in the packaged canvas", async () => {
  await recordFlow(
    { id: "canvas-controls", title: "Change a prototype option in the canvas" },
    async ({ page, url, step, pause, click, checkpoint }) => {
      await page.goto(url)
      const preview = page.getByTitle(`${name} prototype`, { exact: true }).contentFrame()
      const heading = preview.getByRole("heading", { level: 1 })
      await heading.waitFor()
      await expect.poll(() => heading.textContent()).toBe(name)
      const options = page.getByRole("button", { name: "Options", exact: true })
      const panel = page.getByRole("complementary", { name: "Options", exact: true })
      await options.waitFor()
      await panel.waitFor({ state: "hidden" })

      await step("Open Options")
      await pause()
      await click(options)
      await panel.waitFor()
      const projectName = panel.getByRole("textbox", { name: "Project name", exact: true })
      await projectName.waitFor()
      await expect.poll(() => projectName.inputValue()).toBe(name)
      await checkpoint("options-open", "Options shows the prototype's current name")

      await step("Change the project name")
      await pause()
      await click(projectName)
      await projectName.fill(updatedName)
      await expect.poll(() => heading.textContent()).toBe(updatedName)
      await checkpoint("option-updated", "The project name option updates the prototype heading")

      await step("Close Options")
      await pause()
      await click(options)
      await panel.waitFor({ state: "hidden" })
      await heading.waitFor()
      await expect.poll(() => heading.textContent()).toBe(updatedName)
    },
    (record) =>
      withCanvasServer(
        {
          name,
          controls,
          prototypeHtml: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>${name}</title>
    <style>
      body {
        margin: 0;
        color: #24292f;
        font: 16px/1.5 system-ui, sans-serif;
      }
      main {
        box-sizing: border-box;
        max-width: 38rem;
        margin: 4rem auto;
        padding: 2rem;
      }
      h1 {
        margin: 0;
        font-size: 2rem;
      }
      p {
        color: #59636e;
      }
      label {
        display: block;
        margin-top: 2rem;
        font-weight: 600;
      }
      input {
        display: block;
        width: min(100%, 22rem);
        margin-top: 0.5rem;
        padding: 0.6rem 0.75rem;
        border: 1px solid #d0d7de;
        border-radius: 0.375rem;
        font: inherit;
      }
    </style>
  </head>
  <body>
    <main>
      <h1>${name}</h1>
      <label for="project-name">Project name</label>
      <input id="project-name" value="${name}">
      <p>Plan your next project.</p>
    </main>
    <script>
      const input = document.getElementById("project-name")
      input.addEventListener("input", () => {
        document.querySelector("h1").textContent = input.value
      })
    </script>
  </body>
</html>`,
        },
        ({ canvas, workspace }) => record({ url: canvas.url, artifactDirectory: workspace }),
      ),
  )
})
