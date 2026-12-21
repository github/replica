import { expect, it } from "vitest"

import { createArtifactStorage } from "../../server/domains/artifacts/create-artifact-storage"
import { prisma } from "../../server/integrations/prisma"
import { recordFlow } from "./record-flow"

async function seedNewerWelcomeBuild(artifactDirectory: string) {
  const { id: prototypeId } = await prisma.prototype.findFirstOrThrow({
    where: { branchName: "prototype/welcome", repository: { nameWithOwner: "local/validation" } },
    select: { id: true },
  })
  const storage = await createArtifactStorage(
    { provider: "filesystem", directory: artifactDirectory },
    { allowUnpinnedDirectory: true },
  )
  const storageKey = "welcome_build_history"
  const bytes = Buffer.from(
    '<!doctype html><html lang="en"><title>Welcome to Field Notes</title><main><h1>Welcome to Field Notes</h1><p>Keep route notes and trail conditions together.</p></main>',
  )
  const result = await storage.write(storageKey, bytes)
  if (result.status !== "ok") throw new Error(`Could not save the newer Build: ${result.status}.`)

  const finishedAt = new Date()
  await prisma.build.create({
    data: {
      prototypeId,
      number: 2,
      state: "successful",
      startedAt: finishedAt,
      finishedAt,
      artifacts: {
        create: {
          kind: "dist",
          path: "dist/index.html",
          storageKey,
          byteLength: bytes.byteLength,
        },
      },
    },
  })
}

it("opens an older Build from History and keeps it selected after reload", async () => {
  await recordFlow(
    { id: "open-older-build", title: "Open an older Build" },
    async ({ page, url, artifactDirectory, step, pause, click, checkpoint }) => {
      await seedNewerWelcomeBuild(artifactDirectory)
      await page.goto(url)
      await click(page.getByRole("button", { name: "Sign in as local developer", exact: true }))
      await click(
        page
          .getByRole("region", { name: "Prototypes", exact: true })
          .getByRole("link", { name: "Welcome", exact: true }),
      )

      const latest = page
        .getByTitle("Welcome, Build 2 preview", { exact: true })
        .contentFrame()
        .getByRole("heading", { name: "Welcome to Field Notes", exact: true })
      await latest.waitFor()
      await checkpoint("latest-build", "The prototype opens on its latest Build")

      await step("Open Build History")
      await pause()
      const actions = page.getByRole("button", { name: "More actions", exact: true })
      await click(actions)
      await click(page.getByRole("menuitem", { name: "History", exact: true }))
      const history = page.getByRole("list", { name: "History", exact: true })
      const earlier = history.getByRole("link", { name: "Build 1", exact: true })
      await earlier.waitFor()
      await history.getByRole("link", { name: "Build 2", exact: true }).waitFor()
      await checkpoint("history", "History lists the earlier and latest Builds")

      await step("Open Build 1")
      await pause()
      await click(earlier)
      const previous = page
        .getByTitle("Welcome, Build 1 preview", { exact: true })
        .contentFrame()
        .getByRole("heading", { name: "Welcome prototype", exact: true })
      await previous.waitFor()
      await checkpoint("older-build", "Build 1 shows the earlier prototype")

      await step("Reload the older Build")
      await pause()
      await page.reload()
      await previous.waitFor()
      expect(new URL(page.url()).searchParams.get("build")).toBe("1")
      await checkpoint("older-build-restored", "Reloading keeps Build 1 selected")

      await step("Return to the latest Build")
      await pause()
      await click(page.getByRole("button", { name: /^Choose build, v1\b/ }))
      await click(page.getByRole("menuitem", { name: /^v2\b/ }))
      await latest.waitFor()
      await checkpoint("latest-build-restored", "The latest Build is open again")
    },
  )
})
