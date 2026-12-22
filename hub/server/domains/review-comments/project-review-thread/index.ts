import type { ReviewAnchor, ReviewMessage, ReviewThread } from "../types.ts"

/** Whether an undoable root deletion hides the whole thread. */
export function isHiddenReviewThread(thread: Pick<ReviewThread, "root">) {
  return Boolean(thread.root.deletedAt && thread.root.undoExpiresAt)
}

export function removeAnchorText(anchor: ReviewAnchor): ReviewAnchor {
  return anchor.kind === "element"
    ? { ...anchor, accessibleName: "", selectedText: "" }
    : { ...anchor, elements: [] }
}

/**
 * Shapes a thread for one viewer. Only the author of a deleted message learns when its
 * Undo ends. A deleted thread is hidden from everyone except its author, who can review
 * and restore it until Undo ends. Returns null when the viewer cannot see it.
 */
export function projectReviewThread(
  thread: ReviewThread,
  viewerId: string | undefined,
  now: Date,
): ReviewThread | null {
  const deadline = thread.root.undoExpiresAt
  if (isHiddenReviewThread(thread)) {
    if (!deadline || thread.root.author.userId !== viewerId || deadline <= now) return null
    return {
      ...thread,
      anchor: removeAnchorText(thread.anchor),
      resolvedAt: null,
      resolvedBy: null,
      resolutionHistory: [],
      root: {
        ...thread.root,
        mentions: thread.root.mentions ?? [],
        reactions: [],
        undoExpiresAt: deadline,
      },
      // Read-only for review: earlier deleted replies stay text-free and nothing here is restorable alone.
      replies: thread.replies.map((reply) =>
        reply.deletedAt
          ? { ...reply, body: null, mentions: [], reactions: [], undoExpiresAt: null }
          : { ...reply, reactions: [] },
      ),
    }
  }
  function present(message: ReviewMessage): ReviewMessage {
    const restorable =
      message.deletedAt !== null &&
      message.undoExpiresAt !== null &&
      message.author.userId === viewerId &&
      message.undoExpiresAt > now
    return { ...message, undoExpiresAt: restorable ? message.undoExpiresAt : null }
  }
  return { ...thread, root: present(thread.root), replies: thread.replies.map(present) }
}
