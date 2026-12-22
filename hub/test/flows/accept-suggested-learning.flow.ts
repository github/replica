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
      await click(page.getByRole("link", { name: "Learnings", exact: true }))
      const suggestion = page.getByRole("link", { name: new RegExp(guidance) })
      await suggestion.waitFor()
      await page.getByText(/This checkout uses local learning mode/).waitFor()
      await checkpoint("suggestions", "The Learnings list shows the suggested checklist guidance")

      await step("Open the suggestion and review its guidance")
      await click(suggestion)
      const accept = page.getByRole("button", { name: "Accept learning", exact: true })
      await accept.waitFor()
      await checkpoint("suggestion-detail", "The suggestion is open and ready for a decision")

      await step("Accept the suggestion")
      await click(accept)
      await page.getByText("Active", { exact: true }).waitFor()
      await click(page.getByRole("link", { name: "Learnings", exact: true }))
      await click(page.getByRole("link", { name: /^Active/ }))
      await click(page.getByRole("link", { name: new RegExp(guidance) }))
      await page.getByText("Active", { exact: true }).waitFor()
      await checkpoint("active-learning", "The learning stays active after returning to the list")
      const history = page.getByRole("region", { name: "Decision history", exact: true })
      const accepted = history.getByText("Accepted", { exact: true })
      await accepted.scrollIntoViewIfNeeded()
      await checkpoint("decision-history", "The decision history records the acceptance")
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
