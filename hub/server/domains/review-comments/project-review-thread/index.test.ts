import { describe, expect, it } from "vitest"

import type { ReviewMessage, ReviewThread } from "../types.ts"

import { projectReviewThread } from "."

const author = { userId: "author", login: "octocat", name: null }
const reader = { userId: "reader", login: "mona", name: null }
const now = new Date("2026-09-14T12:00:00Z")
const later = new Date("2026-09-15T12:00:00Z")
const deletedAt = new Date("2026-09-14T11:00:00Z")

function message(overrides: Partial<ReviewMessage> = {}): ReviewMessage {
  return {
    id: 1,
    storageId: "comment-1",
    rootId: null,
    body: "Keep this private",
    author,
    createdAt: deletedAt,
    updatedAt: deletedAt,
    editedAt: null,
    deletedAt: null,
    undoExpiresAt: null,
    mentions: [{ login: "mona" }],
    reactions: [{ content: "heart", count: 1, viewerHasReacted: false }],
    ...overrides,
  }
}

function thread(root: ReviewMessage, replies: ReviewMessage[] = []): ReviewThread {
  return {
    id: 1,
    storageId: "thread-1",
    repositoryId: "repository",
    prototype: { id: "prototype", name: null, branch: "main" },
    buildNumber: 1,
    anchor: {
      schemaVersion: 1,
      kind: "element",
      route: { pathname: "/", search: "", hash: "" },
      selector: "#save",
      accessibleName: "Save card ending 4242",
      tagName: "button",
      selectedText: "4242",
      rect: { x: 0, y: 0, width: 10, height: 10 },
      viewport: { width: 100, height: 100, scrollX: 0, scrollY: 0 },
      elementOffset: { x: 0.5, y: 0.5 },
    },
    activityVersion: 2,
    resolvedAt: null,
    resolvedBy: null,
    root,
    replies,
    resolutionHistory: [],
    createdAt: deletedAt,
    updatedAt: deletedAt,
  }
}

describe("projectReviewThread()", () => {
  const hidden = thread(message({ body: "Root", deletedAt, undoExpiresAt: later }), [
    message({ id: 2, storageId: "comment-2", rootId: 1, author: reader, body: "Reply" }),
    message({
      id: 3,
      storageId: "comment-3",
      rootId: 1,
      body: "Deleted earlier",
      deletedAt,
      undoExpiresAt: later,
    }),
  ])

  it("hides a deleted thread from everyone except its author before Undo ends", () => {
    expect(projectReviewThread(hidden, reader.userId, now)).toBeNull()
    expect(projectReviewThread(hidden, undefined, now)).toBeNull()
    expect(projectReviewThread(hidden, author.userId, later)).toBeNull()
  })

  it("gives the author the thread to review and restore, without anchor content", () => {
    const projected = projectReviewThread(hidden, author.userId, now)

    expect(projected?.replies.map(({ body, undoExpiresAt }) => [body, undoExpiresAt])).toEqual([
      ["Reply", null],
      [null, null],
    ])
    expect(projected?.root).toMatchObject({
      body: "Root",
      reactions: [],
      undoExpiresAt: later,
    })
    expect(projected?.anchor).toMatchObject({ accessibleName: "", selectedText: "" })
  })

  it("shows an Undo deadline only to the author of a deleted reply", () => {
    const reply = message({
      id: 2,
      storageId: "comment-2",
      rootId: 1,
      body: null,
      deletedAt,
      undoExpiresAt: later,
    })
    const visible = thread(message(), [reply])

    expect(projectReviewThread(visible, author.userId, now)?.replies[0]?.undoExpiresAt).toEqual(
      later,
    )
    expect(projectReviewThread(visible, reader.userId, now)?.replies[0]?.undoExpiresAt).toBeNull()
    expect(projectReviewThread(visible, author.userId, later)?.replies[0]?.undoExpiresAt).toBeNull()
  })

  it("keeps legacy deleted roots visible as before", () => {
    const legacy = thread(message({ body: null, deletedAt }))

    expect(projectReviewThread(legacy, reader.userId, now)?.root.body).toBeNull()
  })
})
