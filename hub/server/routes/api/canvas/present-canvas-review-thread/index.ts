import type {
  ReviewActor,
  ReviewMessage,
  ReviewThread,
} from "../../../../domains/review-comments/types.ts"
import type { CanvasAuthor, CanvasReplyComment, CanvasRootComment } from "../contracts.ts"

function author(actor: ReviewActor, github: boolean): CanvasAuthor {
  return {
    login: actor.login,
    name: actor.name,
    avatarUrl: github
      ? `https://avatars.githubusercontent.com/${encodeURIComponent(actor.login)}`
      : null,
  }
}

function message(value: ReviewMessage, viewerId: string, github: boolean) {
  const own = value.author.userId === viewerId && value.deletedAt === null
  return {
    id: value.id,
    body: value.body,
    mentions: value.mentions ?? [],
    createdAt: value.createdAt.toISOString(),
    updatedAt: value.updatedAt.toISOString(),
    editedAt: value.editedAt?.toISOString() ?? null,
    deletedAt: value.deletedAt?.toISOString() ?? null,
    author: author(value.author, github),
    viewerCanEdit: own,
    viewerCanDelete: own,
    reactions: value.reactions ?? [],
  }
}

/**
 * Presents one thread in the canvas comment shape: its root, then its replies oldest first.
 * GitHub repositories get avatars from the saved login; local repositories have no GitHub users.
 */
export function presentCanvasReviewThread(
  thread: ReviewThread,
  viewerId: string,
  github: boolean,
): { root: CanvasRootComment; replies: CanvasReplyComment[] } {
  return {
    root: {
      ...message(thread.root, viewerId, github),
      kind: "root",
      buildNumber: thread.buildNumber,
      buildPath: `/repositories/${thread.repositoryId}/prototypes/${thread.prototype.id}?build=${thread.buildNumber}`,
      anchor: thread.anchor,
      resolvedAt: thread.resolvedAt?.toISOString() ?? null,
      resolvedBy: thread.resolvedBy ? author(thread.resolvedBy, github) : null,
      activityVersion: thread.activityVersion,
      viewerLastSeenActivityVersion: thread.viewerLastSeenActivityVersion ?? null,
    },
    replies: thread.replies.map((reply) => ({
      ...message(reply, viewerId, github),
      kind: "reply",
      rootId: thread.id,
    })),
  }
}
