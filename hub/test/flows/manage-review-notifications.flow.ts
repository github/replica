import type { Page } from "playwright"
import { expect, it } from "vitest"

import { prisma } from "../../server/integrations/prisma"
import { localDeveloperIdentity } from "../../server/utils/local-developer-identity"
import { recordFlow } from "./record-flow"

const riley = { login: "review-partner", name: "Riley Reviewer" }
const sam = { login: "design-partner", name: "Sam Designer" }
const replyBody = "The shorter heading works for me."
const mentionBody = "@local-developer can you confirm the new heading copy?"
const previewHeading = "Welcome prototype"

async function seedNotifications() {
  // Local sign-in supports only one identity; seed collaborators without sessions.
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
    const rileyUser = await database.user.create({
      data: { profile: { create: { provider: "local", ...riley } } },
    })
    const samUser = await database.user.create({
      data: { profile: { create: { provider: "local", ...sam } } },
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
    async function comment(author: { id: string }, person: typeof riley, body: string) {
      return database.reviewComment.create({
        data: {
          threadId: thread.id,
          rootId: root.id,
          authorId: author.id,
          authorLogin: person.login,
          authorName: person.name,
          body,
        },
      })
    }
    const samComment = await comment(samUser, sam, "The welcome text fits on one line now.")
    const mention = await comment(samUser, sam, mentionBody)
    const reply = await comment(rileyUser, riley, replyBody)
    const recipientKey = `user:${recipient.userId}`
    // Oldest first: the Inbox lists newest first.
    const activity = [
      { kind: "comment", actor: samUser, person: sam, commentId: samComment.id, read: true },
      { kind: "resolved", actor: rileyUser, person: riley, commentId: root.id, read: true },
      { kind: "reopened", actor: samUser, person: sam, commentId: root.id, read: false },
      {
        kind: "reaction",
        actor: samUser,
        person: sam,
        commentId: root.id,
        read: false,
        reactionContent: "hooray",
      },
      { kind: "mention", actor: samUser, person: sam, commentId: mention.id, read: false },
      { kind: "reply", actor: rileyUser, person: riley, commentId: reply.id, read: false },
    ] as const
    const created: Record<string, number> = {}
    for (const [index, item] of activity.entries()) {
      const notice = await database.reviewNotification.create({
        data: {
          commentId: item.commentId,
          actorId: item.actor.id,
          actorLogin: item.person.login,
          actorName: item.person.name,
          kind: item.kind,
          recipientKey,
          sourceKey: `${item.kind}:${index}`,
          readAt: item.read ? new Date() : null,
          reactionContent: "reactionContent" in item ? item.reactionContent : null,
        },
        select: { publicId: true },
      })
      created[item.kind] = notice.publicId
    }
    return created
  })
}

function inboxPage(page: Page) {
  return page.getByRole("region", { name: "Inbox", exact: true }).filter({
    has: page.getByRole("heading", { name: "Inbox", level: 1, exact: true }),
  })
}

it("works through review notifications until caught up and keeps their saved state", async () => {
  await recordFlow(
    { id: "manage-review-notifications", title: "Manage review notifications" },
    async ({ page, url, step, pause, hover, click, checkpoint }) => {
      await page.goto(url)
      await step("Sign in as the local developer")
      await pause()
      await click(page.getByRole("button", { name: "Sign in as local developer", exact: true }))

      const gallery = page.getByRole("region", { name: "Prototypes", exact: true })
      await gallery.waitFor()
      const ids = await seedNotifications()
      await page.reload({ waitUntil: "domcontentloaded" })
      await gallery.waitFor()

      const navigation = page.getByRole("navigation", {
        name: "Repository navigation",
        exact: true,
      })
      const unreadInboxLink = navigation.getByRole("link", {
        name: "Inbox, unread notifications",
        exact: true,
      })
      const inboxLink = navigation.getByRole("link", { name: /^Inbox(?:, unread notifications)?$/ })
      await unreadInboxLink.waitFor()

      await step("Preview unread activity from the sidebar")
      await pause()
      await hover(unreadInboxLink)
      const preview = page
        .getByRole("region", { name: "Inbox", exact: true })
        .filter({ has: page.getByRole("heading", { name: "Inbox", level: 2, exact: true }) })
      await expect.poll(() => preview.getByRole("listitem").count()).toBe(4)
      await preview.getByText("4 unread items", { exact: true }).waitFor()
      await checkpoint("unread-preview", "The sidebar preview lists only the four unread items")

      await step("Open the full Inbox")
      await pause()
      await click(preview.getByRole("link", { name: "View all", exact: true }))
      const inbox = inboxPage(page)
      // All and Unread are list items too; notification rows are the ones with a link.
      const items = inbox.getByRole("listitem").filter({ has: page.getByRole("link") })
      await expect.poll(() => items.count()).toBe(6)
      for (const action of [
        "replied to a conversation",
        "mentioned you",
        "reacted to your comment",
        "reopened a conversation",
        "resolved a conversation",
        "commented on your prototype",
      ]) {
        await items.filter({ hasText: action }).waitFor()
      }
      await items.filter({ hasText: "reacted to your comment" }).getByText("🎉").waitFor()
      await checkpoint("all-activity", "All shows every kind of review activity, newest first")

      await step("Show only unread activity")
      await pause()
      await click(inbox.getByRole("button", { name: "Unread", exact: true }))
      await expect.poll(() => new URL(page.url()).searchParams.get("unread")).toBe("true")
      await expect.poll(() => items.count()).toBe(4)
      await checkpoint("unread-only", "Unread hides the two items already read")

      function item(name: string, text: string) {
        return items.filter({ hasText: name }).filter({ hasText: text })
      }
      const replyItem = item(riley.name, "replied to a conversation")
      await step("Open Riley’s reply")
      await pause()
      const [opened] = await Promise.all([
        page.waitForResponse(
          (response) =>
            response.url() === `${url}/api/notifications/${ids.reply}` &&
            response.request().method() === "PATCH",
        ),
        click(replyItem.getByRole("link")),
      ])
      expect(opened.ok()).toBe(true)
      await page
        .getByTitle("Welcome, Build 1 preview", { exact: true })
        .contentFrame()
        .getByRole("heading", { name: previewHeading, exact: true })
        .waitFor()
      const conversation = page.getByRole("dialog", { name: "Conversation", exact: true })
      await conversation
        .getByRole("article")
        .filter({ has: page.getByText(replyBody, { exact: true }) })
        .and(page.locator(":focus"))
        .waitFor()
      await checkpoint("focused-reply", "Opening the reply focuses that exact message")

      await step("Return to Inbox and show unread activity")
      await pause()
      await click(inboxLink)
      await expect.poll(() => items.count()).toBe(6)
      await click(inbox.getByRole("button", { name: "Unread", exact: true }))
      await expect.poll(() => items.count()).toBe(3)

      for (const [person, action] of [
        [sam, "mentioned you"],
        [sam, "reacted to your comment"],
        [sam, "reopened a conversation"],
      ] as const) {
        const notice = item(person.name, action)
        await step(`Mark “${action}” as read`)
        await click(notice.getByRole("button", { name: `Mark as read: ${person.login}` }))
        await notice.waitFor({ state: "detached" })
      }
      await inbox.getByText("You are all caught up", { exact: true }).waitFor()
      await checkpoint("caught-up", "Marking the rest as read leaves the Inbox caught up")

      await step("Mark Sam’s mention as unread again")
      await pause()
      await click(inbox.getByRole("button", { name: "All", exact: true }))
      await expect.poll(() => items.count()).toBe(6)
      // The sidebar dot is navigation state; changing the Inbox view refreshes it.
      await navigation.getByRole("link", { name: "Inbox", exact: true }).waitFor()
      const mentionItem = item(sam.name, "mentioned you")
      await click(mentionItem.getByRole("button", { name: `Mark as unread: ${sam.login}` }))
      await mentionItem.getByRole("button", { name: `Mark as read: ${sam.login}` }).waitFor()
      await inbox.getByText("1 unread items", { exact: true }).waitFor()
      await checkpoint("mention-unread", "The mention is unread again and the count shows one")

      await step("Reload to check the saved read states")
      await pause()
      await page.reload({ waitUntil: "domcontentloaded" })
      await mentionItem.getByRole("button", { name: `Mark as read: ${sam.login}` }).waitFor()
      await replyItem.getByRole("button", { name: `Mark as unread: ${riley.login}` }).waitFor()
      await inbox.getByText("1 unread items", { exact: true }).waitFor()
      await unreadInboxLink.waitFor()
      await checkpoint(
        "saved-after-reload",
        "After reload only the mention is unread and the sidebar still flags it",
      )
    },
  )
})
