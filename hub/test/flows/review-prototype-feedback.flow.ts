import { execFile } from "node:child_process"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { promisify } from "node:util"
import { expect, it } from "vitest"

import { prisma } from "../../server/integrations/prisma"
import { withLocalHub } from "../with-local-hub"
import { recordFlow } from "./record-flow"

const feedback = "Make the greeting larger."
const response = "Done in the next Build."
const branchName = "prototype/welcome"
const execute = promisify(execFile)

it("reviews a prototype, then deletes its branch without losing the review", async () => {
  let repositoryPath: string
  async function git(...args: string[]) {
    const { stdout } = await execute("git", ["-C", repositoryPath, ...args])
    return stdout.trim()
  }

  await recordFlow(
    { id: "review-prototype-feedback", title: "Review and delete a prototype" },
    async ({ page, url, step, pause, click, checkpoint }) => {
      await page.goto(url)
      await click(page.getByRole("button", { name: "Sign in as local developer", exact: true }))
      const gallery = page.getByRole("region", { name: "Prototypes", exact: true })
      const welcome = gallery.getByRole("link", { name: "Welcome", exact: true })
      await click(welcome)
      const preview = page.getByTitle("Welcome, Build 1 preview", { exact: true }).contentFrame()
      const heading = preview.getByRole("heading", { name: "Welcome prototype", exact: true })
      await heading.waitFor()
      const actions = page.getByRole("button", { name: "Comment actions", exact: true })
      await expect.poll(() => actions.isEnabled()).toBe(true)
      await checkpoint("prototype", "The Welcome Build is ready for review")

      await step("Comment on the heading")
      await pause()
      await click(actions)
      await click(page.getByRole("menuitem", { name: /^Add a comment/ }))
      await click(heading)
      const comment = page.getByRole("textbox", { name: "Comment", exact: true })
      await comment.fill(feedback)
      await click(page.getByRole("button", { name: "Comment", exact: true }))
      await page.getByText(feedback, { exact: true }).first().waitFor()
      await checkpoint("commented", "The comment is saved on the Build")

      await step("Reply to the comment")
      await pause()
      const reply = page.getByRole("textbox", { name: "Reply", exact: true })
      if (!(await reply.isVisible())) {
        await click(page.getByText(feedback, { exact: true }).first())
      }
      await reply.fill(response)
      await click(page.getByRole("button", { name: "Reply", exact: true }))
      await page.getByText(response, { exact: true }).first().waitFor()
      await checkpoint("replied", "The reply appears in the thread")

      await step("Resolve the thread")
      await pause()
      const resolve = page.getByRole("button", { name: "Resolve", exact: true })
      await expect.poll(() => resolve.isEnabled()).toBe(true)
      await click(resolve)
      await page
        .getByText(/^Resolved by /)
        .first()
        .waitFor()
      await checkpoint("resolved", "The thread is resolved")

      await step("Open More actions and choose Delete prototype")
      await pause()
      await click(page.getByRole("button", { name: "More actions", exact: true }))
      await click(page.getByRole("menuitem", { name: "Delete prototype", exact: true }))
      const confirmation = page.getByRole("alertdialog", { name: "Delete Welcome", exact: true })
      await confirmation.getByText(branchName, { exact: true }).waitFor()
      await checkpoint("confirm-deletion", "The dialog names the exact branch before deleting it")

      await step("Delete the branch and return to the gallery")
      await pause()
      await click(
        confirmation.getByRole("button", { name: "Delete prototype and branch", exact: true }),
      )
      await gallery.waitFor()
      expect(await welcome.count()).toBe(0)
      expect(await git("branch", "--sort=refname", "--format=%(refname:short)")).toBe(
        "main\nprototype/no-build",
      )

      const prototype = await prisma.prototype.findFirstOrThrow({
        where: { repository: { localPath: repositoryPath }, branchName },
        select: {
          branchDeletedAt: true,
          _count: { select: { builds: true, reviewThreads: true } },
        },
      })
      expect(prototype.branchDeletedAt).not.toBeNull()
      expect(prototype._count).toEqual({ builds: 1, reviewThreads: 1 })
      await checkpoint("deleted", "Welcome is no longer listed. Its Build and review stay in Hub")
    },
    (run) =>
      withLocalHub(async (hub) => {
        repositoryPath = join(hub.root, "validation")
        await mkdir(repositoryPath)
        await git("init", "--quiet", "--initial-branch=main")
        await git(
          "-c",
          "user.name=Local",
          "-c",
          "user.email=local@example.com",
          "-c",
          "commit.gpgSign=false",
          "-c",
          "core.hooksPath=/dev/null",
          "commit",
          "--quiet",
          "--allow-empty",
          "--message=Initial",
        )
        await git("branch", branchName)
        await git("branch", "prototype/no-build", branchName)
        await run(hub)
      }),
  )
})
