import { expect, it } from "vitest"

import { withCanvasServer } from "../../script/canvas-browser-harness/index.mjs"
import { recordFlow } from "./record-flow"

const name = "Project planner"
const updatedName = "Quarterly roadmap"
const controls = {
  version: 1,
  scope: "planner",
  groups: [
    { id: "project", label: "Project" },
    { id: "appearance", label: "Appearance" },
  ],
  controls: [
    {
      id: "project-name",
      label: "Project name",
      type: "text",
      default: name,
      group: "project",
      binding: { type: "field", selector: "#project-name" },
    },
    {
      id: "summary",
      label: "Project summary",
      type: "textarea",
      default: "Plan the next release.",
      group: "project",
      binding: { type: "field", selector: "#summary" },
    },
    {
      id: "weeks",
      label: "Weeks to show",
      type: "number",
      default: 4,
      min: 1,
      max: 12,
      group: "project",
      binding: { type: "field", selector: "#weeks" },
    },
    {
      id: "milestones",
      label: "Show milestones",
      type: "boolean",
      default: true,
      group: "project",
      binding: { type: "field", selector: "#milestones" },
    },
    {
      id: "details",
      label: "Card details",
      type: "checkboxGroup",
      options: ["Owner", "Due date"],
      default: ["Owner", "Due date"],
      group: "project",
      binding: { type: "field", selector: "#details" },
    },
    {
      id: "sort",
      label: "Sort tasks by",
      type: "select",
      options: ["Due date", "Priority"],
      default: "Due date",
      group: "appearance",
      binding: { type: "field", selector: "#sort" },
    },
    {
      id: "layout",
      label: "Task layout",
      type: "radio",
      options: ["List", "Board"],
      default: "List",
      group: "appearance",
      binding: { type: "field", selector: "#layout" },
    },
    {
      id: "density",
      label: "Card density",
      type: "segmented",
      options: ["Comfortable", "Compact"],
      default: "Comfortable",
      group: "appearance",
      binding: { type: "field", selector: "#density" },
    },
    {
      id: "spacing",
      label: "Card spacing",
      type: "slider",
      default: 16,
      min: 8,
      max: 32,
      step: 4,
      group: "appearance",
      binding: { type: "field", selector: "#spacing" },
    },
    {
      id: "accent",
      label: "Accent color",
      type: "color",
      default: "#0969da",
      group: "appearance",
      binding: { type: "field", selector: "#accent" },
    },
    {
      id: "add-milestone",
      label: "Add a milestone",
      type: "button",
      group: "appearance",
      binding: { type: "button", selector: "#add-milestone" },
    },
  ],
}

it("explores, changes, and resets prototype options in the packaged canvas", async () => {
  await recordFlow(
    { id: "canvas-controls", title: "Explore prototype options in the canvas" },
    async ({ page, url, step, pause, click, drag, checkpoint }) => {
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
      const milestones = panel.getByRole("checkbox", { name: "Show milestones", exact: true })
      const milestone = preview.getByText("Review release scope", { exact: true })
      const collapseProject = panel.getByRole("button", { name: "Collapse Project", exact: true })
      const collapseAppearance = panel.getByRole("button", {
        name: "Collapse Appearance",
        exact: true,
      })
      await projectName.waitFor()
      await expect.poll(() => projectName.inputValue()).toBe(name)
      await click(collapseAppearance)
      await panel.getByRole("textbox", { name: "Project summary", exact: true }).waitFor()
      await panel.getByRole("spinbutton", { name: "Weeks to show", exact: true }).waitFor()
      await panel.getByRole("checkbox", { name: "Due date", exact: true }).waitFor()
      await checkpoint("options-open", "Project options show text, numbers, and checkboxes")

      await step("Rename the project and hide milestones")
      await pause()
      await click(projectName)
      await projectName.fill(updatedName)
      await click(milestones)
      await expect.poll(() => heading.textContent()).toBe(updatedName)
      await milestone.waitFor({ state: "hidden" })
      await checkpoint(
        "option-updated",
        "The live preview shows the new title and hides milestones",
      )

      await step("Explore appearance options")
      await pause()
      await click(collapseProject)
      await click(panel.getByRole("button", { name: "Expand Appearance", exact: true }))
      const sort = panel.getByRole("combobox", { name: "Sort tasks by", exact: true })
      await sort.waitFor()
      await panel.getByRole("radio", { name: "Board", exact: true }).waitFor()
      await panel.getByText("Compact", { exact: true }).waitFor()
      await panel.getByRole("slider", { name: "Card spacing", exact: true }).waitFor()
      await panel.getByLabel("Accent color", { exact: true }).waitFor()
      const action = panel.getByRole("button", { name: "Add a milestone", exact: true })
      await action.waitFor()
      await checkpoint(
        "appearance",
        "Appearance shows the dropdown, choices, slider, color, and action",
      )
      await click(action)
      await expect.poll(() => preview.getByRole("status").textContent()).toBe("Milestone added")

      await step("Move the Options panel")
      await pause()
      const initialPanel = await panel.boundingBox()
      if (!initialPanel) throw new Error("The Options panel is not visible.")
      await drag(panel.getByRole("button", { name: "Move options", exact: true }), heading)
      await expect
        .poll(async () => {
          const moved = await panel.boundingBox()
          return moved ? Math.abs(moved.x - initialPanel.x) : 0
        })
        .toBeGreaterThan(40)
      await checkpoint("options-moved", "The Options panel stays open in its new position")

      await step("Collapse and expand the Options panel")
      await pause()
      await click(panel.getByRole("button", { name: "Collapse options", exact: true }))
      await sort.waitFor({ state: "hidden" })
      await checkpoint("options-collapsed", "The collapsed panel leaves only its header")
      await click(panel.getByRole("button", { name: "Expand options", exact: true }))
      await sort.waitFor()

      await step("Close Options")
      await pause()
      await click(options)
      await panel.waitFor({ state: "hidden" })
      await heading.waitFor()
      await expect.poll(() => heading.textContent()).toBe(updatedName)

      await step("Reload the preview")
      await pause()
      await Promise.all([
        page.waitForEvent(
          "framenavigated",
          (frame) => frame !== page.mainFrame() && frame.url().startsWith("http://127.0.0.1"),
        ),
        click(page.getByRole("button", { name: "Reload preview", exact: true })),
      ])
      await expect.poll(() => heading.textContent()).toBe(updatedName)
      await milestone.waitFor({ state: "hidden" })
      await click(options)
      await panel.waitFor()
      await click(panel.getByRole("button", { name: "Expand Project", exact: true }))
      await expect.poll(() => projectName.inputValue()).toBe(updatedName)
      expect(await milestones.isChecked()).toBe(false)
      await checkpoint(
        "option-persisted",
        "The title and milestone setting survive a preview reload",
      )

      await step("Reset all options")
      await pause()
      await click(panel.getByRole("button", { name: "Reset all options", exact: true }))
      await expect.poll(() => projectName.inputValue()).toBe(name)
      await expect.poll(() => heading.textContent()).toBe(name)
      await milestone.waitFor()
      expect(await milestones.isChecked()).toBe(true)
      await checkpoint("options-reset", "Reset all options restores the title and shows milestones")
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
        margin-top: 0.75rem;
        font-size: 0.875rem;
        font-weight: 600;
      }
      input:not([type="checkbox"]), textarea, select {
        display: block;
        width: min(100%, 22rem);
        margin-top: 0.25rem;
        padding: 0.35rem 0.5rem;
        border: 1px solid #d0d7de;
        border-radius: 0.375rem;
        font: inherit;
      }
      button {
        padding: 0.35rem 0.5rem;
        border: 1px solid #d0d7de;
        border-radius: 0.375rem;
        background: #f6f8fa;
        font: inherit;
      }
    </style>
  </head>
  <body>
    <main>
      <h1>${name}</h1>
      <button id="add-milestone" type="button">Add a milestone</button>
      <p role="status"></p>
      <label for="project-name">Project name</label>
      <input id="project-name" value="${name}">
      <label>Project summary <textarea id="summary">Plan the next release.</textarea></label>
      <label>Weeks to show <input id="weeks" type="number" min="1" max="12" value="4"></label>
      <label>Show milestones <input id="milestones" type="checkbox" checked></label>
      <ul id="milestone-list"><li>Review release scope</li></ul>
      <label>Card details <select id="details" multiple>
        <option selected>Owner</option><option selected>Due date</option>
      </select></label>
      <label>Sort tasks by <select id="sort"><option>Due date</option><option>Priority</option></select></label>
      <label>Task layout <select id="layout"><option>List</option><option>Board</option></select></label>
      <label>Card density <select id="density"><option>Comfortable</option><option>Compact</option></select></label>
      <label>Card spacing <input id="spacing" type="range" min="8" max="32" step="4" value="16"></label>
      <label>Accent color <input id="accent" type="color" value="#0969da"></label>
    </main>
    <script>
      const input = document.getElementById("project-name")
      input.addEventListener("input", () => {
        document.querySelector("h1").textContent = input.value
      })
      const milestones = document.getElementById("milestones")
      const list = document.getElementById("milestone-list")
      milestones.addEventListener("change", () => {
        list.hidden = !milestones.checked
      })
      document.getElementById("add-milestone").addEventListener("click", () => {
        const milestone = document.createElement("li")
        milestone.textContent = "Prepare release notes"
        list.append(milestone)
        document.querySelector("[role=status]").textContent = "Milestone added"
      })
    </script>
  </body>
</html>`,
        },
        ({ canvas, workspace }) => record({ url: canvas.url, artifactDirectory: workspace }),
      ),
  )
})
