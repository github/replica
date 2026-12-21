import { expect, it } from "vitest"

import { prisma } from "../../server/integrations/prisma"
import { localDeveloperIdentity } from "../../server/utils/local-developer-identity"
import { recordFlow } from "./record-flow"

const reviewer = { login: "review-partner", name: "Riley Reviewer" }
const replyBody = "The shorter heading works for me."
const previewHeading = "Welcome prototype"

async function seedReplyNotice() {
  // Local sign-in supports only one identity; seed the other reviewer without a session.
  return prisma.$transaction(async (database) => {
    const recipient = await database.externalIdentity.findUniqueOrThrow({
      where: { provider_issuer_subject: localDeveloperIdentity },
    })
    const build = await database.build.findFirstOrThrow({
      where: {
        number: 1,
        prototype: {
          branchName: "prototype/welcome",
          repository: { nameWithOwner: "local/validation" },
        },
      },
      select: { id: true, prototype: { select: { id: true, repositoryId: true } } },
    })
    const author = await database.user.create({
      data: { profile: { create: { provider: "local", ...reviewer } } },
    })
    const thread = await database.reviewThread.create({
      data: {
        repositoryId: build.prototype.repositoryId,
        prototypeId: build.prototype.id,
        buildId: build.id,
        activityVersion: 2,
        collaborationVersion: 2,
        anchor: {
          schemaVersion: 1,
          kind: "element",
          route: { pathname: "/", search: "", hash: "" },
          selector: "main > h1",
          accessibleName: previewHeading,
          tagName: "h1",
          selectedText: "",
          rect: { x: 8, y: 20, width: 280, height: 38 },
          viewport: { width: 1280, height: 720, scrollX: 0, scrollY: 0 },
          elementOffset: { x: 0.18, y: 0.5 },
        },
      },
    })
    const root = await database.reviewComment.create({
      data: {
        threadId: thread.id,
        authorId: recipient.userId,
        authorLogin: localDeveloperIdentity.subject,
        authorName: "Local developer",
        body: "Could we shorten the welcome heading?",
      },
    })
    const reply = await database.reviewComment.create({
      data: {
        threadId: thread.id,
        rootId: root.id,
        authorId: author.id,
        authorLogin: reviewer.login,
        authorName: reviewer.name,
        body: replyBody,
      },
    })
    return database.reviewNotification.create({
      data: {
        commentId: reply.id,
        actorId: author.id,
        actorLogin: reviewer.login,
        actorName: reviewer.name,
        kind: "reply",
        recipientKey: `user:${recipient.userId}`,
        sourceKey: `reply:${reply.id}`,
      },
      select: { publicId: true },
    })
  })
}

it("follows an unread review notification to its reply and keeps it read after reload", async () => {
  await recordFlow(
    { id: "follow-review-notification", title: "Follow a review notification" },
    async ({ page, url, step, pause, click, checkpoint }) => {
      await page.goto(url)
      await step("Sign in as the local developer")
      await pause()
      await click(page.getByRole("button", { name: "Sign in as local developer", exact: true }))

      const gallery = page.getByRole("region", { name: "Prototypes", exact: true })
      await gallery.waitFor()
      const { publicId } = await seedReplyNotice()
      await page.reload({ waitUntil: "domcontentloaded" })
      await gallery.waitFor()
      const inboxLink = page
        .getByRole("navigation", { name: "Repository navigation", exact: true })
        .getByRole("link", { name: /^Inbox(?:, unread notifications)?$/ })
      await step("Open Inbox")
      await pause()
      await click(inboxLink)
      const inbox = page.getByRole("region", { name: "Inbox", exact: true }).filter({
        has: page.getByRole("heading", { name: "Inbox", level: 1, exact: true }),
      })
      const replyText = page.getByText(replyBody, { exact: true })
      const notice = inbox.getByRole("listitem").filter({ has: replyText })
      const markRead = notice.getByRole("button", {
        name: `Mark as read: ${reviewer.login}`,
        exact: true,
      })
      const markUnread = notice.getByRole("button", {
        name: `Mark as unread: ${reviewer.login}`,
        exact: true,
      })
      await markRead.waitFor()
      await checkpoint("unread-notice", "Inbox shows Riley’s unread reply on Welcome")

      await step("Open the unread reply")
      await pause()
      const [saved] = await Promise.all([
        page.waitForResponse(
          (response) =>
            response.url() === `${url}/api/notifications/${publicId}` &&
            response.request().method() === "PATCH",
        ),
        click(notice.getByRole("link")),
      ])
      expect(saved.ok()).toBe(true)
      await page
        .getByTitle("Welcome, Build 1 preview", { exact: true })
        .contentFrame()
        .getByRole("heading", { name: previewHeading, exact: true })
        .waitFor()
      const conversation = page.getByRole("dialog", { name: "Conversation", exact: true })
      const reply = conversation.getByRole("article").filter({ has: replyText })
      await reply.and(page.locator(":focus")).waitFor()
      await checkpoint("focused-reply", "The Welcome conversation focuses Riley’s exact reply")

      await step("Return to Inbox")
      await pause()
      await click(inboxLink)
      await markUnread.waitFor()
      await checkpoint("read-notice", "The same reply notice is now read")

      await step("Reload Inbox to check the saved read state")
      await pause()
      await page.reload()
      await markUnread.waitFor()
      await checkpoint("read-after-reload", "The reply notice stays read after reload")
    },
  )
})
