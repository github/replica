import { join } from "node:path"

import { it } from "vitest"

import { prisma } from "../../server/integrations/prisma"
import { withLocalHub } from "../with-local-hub"
import { seedLearning } from "../flow-fixtures/seed-learning.mjs"
import { recordFlow } from "./record-flow"

const guidance = "Show an owner beside every release task."

it("accepts a Solo learning and shows the saved decision", async () => {
  let repositoryId: string
  await recordFlow(
    { id: "accept-suggested-learning", title: "Accept a suggested learning" },
    async ({ page, url, step, click, checkpoint }) => {
      const learnings = new URL(`/repositories/${repositoryId}/learnings`, url).href
      await page.goto(url)
      await click(page.getByRole("button", { name: "Sign in as local developer", exact: true }))
      await page.getByRole("button", { name: /^Account menu for / }).waitFor()
      const { membershipId } = await prisma.hubSession.findFirstOrThrow({
        select: { membershipId: true },
      })
      await prisma.repositoryAccessGrant.create({
        data: { repositoryId, membershipId, accessLevel: "ADMIN", observedAt: new Date() },
      })
      await step("Open the list of suggested learnings")
      await page.goto(learnings)
      const suggestion = page.getByRole("link", { name: new RegExp(guidance) })
      await suggestion.waitFor()
      await checkpoint("suggestions", "The Learnings list shows the suggested checklist guidance")

      await step("Open the suggestion and review its guidance")
      await click(suggestion)
      const accept = page.getByRole("button", { name: "Accept learning", exact: true })
      await accept.waitFor()
      await checkpoint("suggestion-detail", "The suggestion is open and ready for a decision")

      await step("Accept the suggestion")
      await click(accept)
      await page.getByText("Active", { exact: true }).waitFor()
      await page.reload()
      await page.getByText("Active", { exact: true }).waitFor()
      await checkpoint("active-learning", "The learning is still active after reloading")
      const history = page.getByRole("region", { name: "Decision history", exact: true })
      const accepted = history.getByText("Accepted", { exact: true })
      await accepted.scrollIntoViewIfNeeded()
      await checkpoint("decision-history", "The decision history records the acceptance")

      // Local checkouts hide the agents link, so open its address directly.
      await step("Open agent connections for this repository")
      await page.goto(`${learnings}/agents`)
      await page.getByRole("heading", { name: "Connect an agent", exact: true }).waitFor()
      await page.getByText(/Hub can connect agents only to GitHub repositories/).waitFor()
      await page.getByText("No agents are connected to your Hub account.").waitFor()
      await checkpoint("agent-connections", "Agent setup points this local checkout to local mode")
    },
    (record) =>
      withLocalHub(async (hub) => {
        await seedLearning(join(hub.root, "validation"), guidance)
        const repository = await prisma.repository.findFirstOrThrow({
          where: { nameWithOwner: "local/validation" },
          select: { id: true },
        })
        repositoryId = repository.id
        await record(hub)
      }),
  )
})
