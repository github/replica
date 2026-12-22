import type {
  ReviewComment,
  ReviewReply,
  ReviewRootComment,
  ReviewThread,
} from "@utils/review-comment/types"
import { getReviewThreadParticipants } from "@utils/get-review-thread-participants"

/** Whether a thread's author deleted it and can still restore it. */
export function isRestorableReviewThread(root: ReviewRootComment, now = Date.now()) {
  return (
    root.deletedAt !== null && Boolean(root.undoExpiresAt) && Date.parse(root.undoExpiresAt!) > now
  )
}

/** A thread the viewer deleted and can still review and restore. */
export interface RestorableReviewThread {
  root: ReviewRootComment
  replies: ReviewReply[]
}

/** Lists threads the viewer deleted and can still restore, newest deletion first. */
export function listRestorableReviewThreads(
  comments: ReviewComment[],
  now = Date.now(),
): RestorableReviewThread[] {
  return comments
    .filter(
      (comment): comment is ReviewRootComment =>
        comment.kind === "root" && isRestorableReviewThread(comment, now),
    )
    .sort(
      (first, second) =>
        Date.parse(second.deletedAt ?? "") - Date.parse(first.deletedAt ?? "") ||
        second.id - first.id,
    )
    .map((root) => ({
      root,
      replies: comments
        .filter(
          (comment): comment is ReviewReply =>
            comment.kind === "reply" && comment.rootId === root.id,
        )
        .sort(
          (first, second) =>
            Date.parse(first.createdAt) - Date.parse(second.createdAt) || first.id - second.id,
        ),
    }))
}

/**
 * Groups comments into threads. Deleted replies stay in place as text-free placeholders.
 * Threads deleted with Undo are left out; their author sees them in the restorable list.
 */
export function groupReviewCommentsIntoThreads(comments: ReviewComment[]): ReviewThread[] {
  const roots = new Map<number, ReviewRootComment>()
  const replies = new Map<number, ReviewReply[]>()

  for (const comment of comments) {
    if (comment.kind === "root") {
      roots.set(comment.id, comment)
      continue
    }

    const threadReplies = replies.get(comment.rootId) ?? []
    threadReplies.push(comment)
    replies.set(comment.rootId, threadReplies)
  }

  return Array.from(roots.values())
    .flatMap((root) => {
      if (root.deletedAt !== null && root.undoExpiresAt) return []
      const threadReplies = (replies.get(root.id) ?? []).sort(
        (first, second) =>
          Date.parse(first.createdAt) - Date.parse(second.createdAt) || first.id - second.id,
      )
      const liveReplies = threadReplies.filter((reply) => reply.deletedAt === null)
      if (root.deletedAt !== null && liveReplies.length === 0) return []

      return [
        {
          root,
          replies: threadReplies,
          participants: getReviewThreadParticipants(
            root.author,
            liveReplies.map((reply) => reply.author),
          ),
          lastActivityAt: liveReplies.at(-1)?.createdAt ?? root.createdAt,
          unread:
            root.viewerLastSeenActivityVersion === null ||
            root.viewerLastSeenActivityVersion < root.activityVersion,
        },
      ]
    })
    .sort(
      (first, second) =>
        Date.parse(second.lastActivityAt) - Date.parse(first.lastActivityAt) ||
        second.root.id - first.root.id,
    )
}
