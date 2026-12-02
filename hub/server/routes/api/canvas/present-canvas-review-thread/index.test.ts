import { describe, expect, it } from "vitest"

import type { ReviewThread } from "../../../../domains/review-comments/types"

import { presentCanvasReviewThread } from "."

describe("presentCanvasReviewThread()", () => {
  it("gives GitHub authors their avatar by login and local authors none", () => {
    const mona = { userId: "mona-id", login: "mona", name: "Mona" }
    const at = new Date("2026-12-01T00:00:00Z")
    const message = {
      storageId: "storage",
      author: mona,
      body: "Looks good",
      createdAt: at,
      updatedAt: at,
      editedAt: null,
      deletedAt: null,
    }
    const thread = {
      id: 1,
      storageId: "thread",
      repositoryId: "repository-id",
      prototype: { id: "prototype-id", name: "Draft", branch: "draft" },
      buildNumber: 1,
      anchor: {},
      activityVersion: 2,
      resolvedAt: at,
      resolvedBy: mona,
      root: { ...message, id: 1, rootId: null },
      replies: [{ ...message, id: 2, rootId: 1 }],
      resolutionHistory: [],
      createdAt: at,
      updatedAt: at,
    } as unknown as ReviewThread

    const github = presentCanvasReviewThread(thread, "viewer-id", true)
    const avatar = "https://avatars.githubusercontent.com/mona"
    expect(github.root.author.avatarUrl).toBe(avatar)
    expect(github.root.resolvedBy?.avatarUrl).toBe(avatar)
    expect(github.replies[0]?.author.avatarUrl).toBe(avatar)
    expect(presentCanvasReviewThread(thread, "viewer-id", false).root.author.avatarUrl).toBeNull()
  })
})
