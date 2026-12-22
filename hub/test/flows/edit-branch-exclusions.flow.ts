import type { Route } from "playwright"
import { expect, it } from "vitest"

import { recordFlow } from "./record-flow"

const repositoryName = "local/validation"
const savedPrefixes = ["dependabot/", "release/"]

it("edits branch exclusions up to the pull request step without creating one", async () => {
  await recordFlow(
    { id: "edit-branch-exclusions", title: "Edit branch exclusions" },
    async ({ page, url, step, pause, hover, click, checkpoint }) => {
      // Branch exclusions need a GitHub-connected repository and the GitHub App, which a local
      // Hub cannot reach. Present the local repository as GitHub-connected, answer the settings
      // read with synthetic configuration, and refuse any proposal so GitHub is never changed.
      let repository: { id: string } | undefined
      const proposals: string[] = []
      await page.route(
        (target) => target.pathname === "/api/workspace",
        async (route: Route) => {
          const response = await route.fetch()
          const workspace = (await response.json()) as {
            repositories: {
              id: string
              nameWithOwner: string
              capabilities?: Record<string, unknown>
            }[]
          }
          for (const item of workspace.repositories) {
            if (item.nameWithOwner !== repositoryName) continue
            item.capabilities = { ...item.capabilities, local: false, administerRepository: true }
            repository = item
          }
          await route.fulfill({ response, json: workspace })
        },
      )
      await page.route(
        (target) => /^\/api\/repositories\/[^/]+\/branch-exclusions$/.test(target.pathname),
        async (route: Route) => {
          if (route.request().method() !== "GET") {
            proposals.push(route.request().method())
            await route.abort()
            return
          }
          await route.fulfill({
            json: {
              repository,
              prefixes: savedPrefixes,
              revision: "0000000000000000000000000000000000000001",
              configText: JSON.stringify({ version: 1, hub: { excludedBranches: savedPrefixes } }),
              permissions: {
                state: "available",
                detail: "The GitHub App can request the permissions needed to propose this change.",
              },
              workflow: {
                state: "configured",
                detail: "The Replica build workflow skips branches that match these prefixes.",
              },
            },
          })
        },
      )

      await page.goto(url)
      await click(page.getByRole("button", { name: "Sign in as local developer", exact: true }))
      await page.getByRole("region", { name: "Prototypes", exact: true }).waitFor()

      await step("Open Branch exclusions in Settings")
      await pause()
      await click(
        page
          .getByRole("navigation", { name: "Security and settings", exact: true })
          .getByRole("link", { name: "Settings", exact: true }),
      )
      await click(
        page
          .getByRole("navigation", { name: "Settings sections", exact: true })
          .getByRole("link", { name: "Branch exclusions", exact: true }),
      )
      const saved = page.getByRole("region", { name: "Excluded branch prefixes", exact: true })
      for (const prefix of savedPrefixes) await saved.getByText(prefix, { exact: true }).waitFor()
      await checkpoint("saved-exclusions", "Settings lists the repository's excluded prefixes")

      await step("Add a prefix and remove one")
      await pause()
      await click(saved.getByRole("button", { name: "Edit", exact: true }))
      const editor = page.getByRole("dialog", { name: "Edit branch exclusions", exact: true })
      const add = editor.getByRole("textbox", { name: "Add prefixes", exact: true })
      await click(add)
      await add.pressSequentially("experiment", { delay: 40 })
      await click(editor.getByRole("button", { name: "Add", exact: true }))
      await editor.getByRole("listitem", { name: "experiment/ (Added)", exact: true }).waitFor()
      await click(editor.getByRole("button", { name: "Remove release/", exact: true }))
      await editor.getByRole("listitem", { name: "release/ (Deleted)", exact: true }).waitFor()

      await step("Check the proposed configuration")
      await pause()
      await click(editor.getByText("Make this change manually", { exact: true }))
      const proposed = JSON.parse(
        (await editor.getByLabel("Proposed .github/replica.json", { exact: true }).textContent()) ??
          "",
      ) as { hub: { excludedBranches: string[] } }
      expect(proposed.hub.excludedBranches).toEqual(["dependabot/", "experiment/"])

      const create = editor.getByRole("button", { name: "Create pull request", exact: true })
      await expect.poll(() => create.isEnabled()).toBe(true)
      await step("Stop before creating the pull request on GitHub", "top")
      await pause()
      await hover(create)
      // The dialog's scroll animation cannot finish while the dialog is open.
      await editor.evaluate((dialog) => {
        for (const animation of dialog.getAnimations({ subtree: true })) {
          if (animation.timeline && !(animation.timeline instanceof DocumentTimeline)) {
            animation.cancel()
          }
        }
      })
      await checkpoint(
        "ready-to-propose",
        "The edits are ready for a pull request, which this recording does not create",
      )

      await click(editor.getByRole("button", { name: "Cancel", exact: true }))
      await editor.waitFor({ state: "hidden" })
      await saved.getByText("release/", { exact: true }).waitFor()
      expect(proposals).toEqual([])
    },
  )
})
