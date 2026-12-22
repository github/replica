import { expect, it } from "vitest"

import { prisma } from "../../server/integrations/prisma"
import { localDeveloperIdentity } from "../../server/utils/local-developer-identity"
import { recordFlow } from "./record-flow"

it("keeps the search, author filter, and list layout after reload", async () => {
  await recordFlow(
    { id: "find-prototype", title: "Find a prototype" },
    async ({ page, url, step, pause, click, press, checkpoint }) => {
      await page.goto(url)
      await click(page.getByRole("button", { name: "Sign in as local developer", exact: true }))
      const results = page.getByRole("region", { name: "Prototypes", exact: true })
      await results.waitFor()

      const { userId: authorId } = await prisma.externalIdentity.findUniqueOrThrow({
        where: { provider_issuer_subject: localDeveloperIdentity },
        select: { userId: true },
      })
      const repository = { nameWithOwner: "local/validation" }
      const ownedName = "Trail notes"
      const otherName = "Trail map"
      const unrelatedName = "Route alerts"
      await prisma.$transaction([
        prisma.prototype.updateMany({
          where: { repository, branchName: "prototype/welcome" },
          data: { authorId, name: ownedName },
        }),
        prisma.prototype.updateMany({
          where: { repository, branchName: "prototype/no-build" },
          data: { name: otherName },
        }),
        prisma.prototype.updateMany({
          where: { repository, branchName: "prototype/listing-example-1" },
          data: { authorId, name: unrelatedName },
        }),
      ])
      await page.reload()

      const owned = results.getByRole("link", { name: ownedName, exact: true })
      const other = results.getByRole("link", { name: otherName, exact: true })
      const unrelated = results.getByRole("link", { name: unrelatedName, exact: true })
      await unrelated.waitFor()
      const search = page.getByRole("searchbox", { name: "Search prototypes", exact: true })

      await step("Search prototypes for Trail")
      await pause()
      await click(search)
      await search.fill("Trail")
      await press("Enter")
      await owned.waitFor()
      await other.waitFor()
      await unrelated.waitFor({ state: "hidden" })
      await checkpoint("search", "Search finds Trail notes and Trail map")

      await step("Show only my prototypes")
      await pause()
      await click(page.getByRole("button", { name: "User: All users", exact: true }))
      await click(page.getByRole("option", { name: /^Me\b/ }))
      await other.waitFor({ state: "hidden" })
      await owned.waitFor()
      expect(await unrelated.count()).toBe(0)
      await checkpoint("filtered", "My Trail notes prototype is the only result")

      await step("Switch to list view")
      await pause()
      await click(page.getByRole("button", { name: "List view", exact: true }))
      const row = results.getByRole("row").filter({
        has: page.getByRole("link", { name: ownedName, exact: true }),
      })
      await row.waitFor()
      await checkpoint("list-view", "The filtered result is shown in a list")

      await step("Reload the filtered list")
      await pause()
      await page.reload()
      await row.waitFor()
      await page.getByRole("button", { name: "User: Me", exact: true }).waitFor()
      expect(await search.inputValue()).toBe("Trail")
      expect(await other.count()).toBe(0)
      expect(await unrelated.count()).toBe(0)
      await checkpoint("list-restored", "Search, user filter and list view survive reload")
    },
  )
})
