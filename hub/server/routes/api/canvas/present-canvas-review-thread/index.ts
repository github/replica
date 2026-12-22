import type {
  ReviewActor,
  ReviewMessage,
  ReviewThread,
} from "../../../../domains/review-comments/types.ts"
import type { CanvasAuthor, CanvasReplyComment, CanvasRootComment } from "../contracts.ts"

type Avatars = ReadonlyMap<string, string>

function author(actor: ReviewActor, avatars: Avatars): CanvasAuthor {
  return { login: actor.login, name: actor.name, avatarUrl: avatars.get(actor.userId) ?? null }
}

function message(value: ReviewMessage, viewerId: string, avatars: Avatars) {
  const own = value.author.userId === viewerId && value.deletedAt === null
  return {
    id: value.id,
    body: value.body,
    mentions: value.mentions ?? [],
    createdAt: value.createdAt.toISOString(),
    updatedAt: value.updatedAt.toISOString(),
    editedAt: value.editedAt?.toISOString() ?? null,
    deletedAt: value.deletedAt?.toISOString() ?? null,
    undoExpiresAt: value.undoExpiresAt?.toISOString() ?? null,
    author: author(value.author, avatars),
    viewerCanEdit: own,
    viewerCanDelete: own,
    reactions: value.reactions ?? [],
  }
}

/**
 * Presents one thread in the canvas comment shape: its root, then its replies oldest first.
 * `avatars` maps Hub user IDs to avatar addresses; authors without one have no avatar.
 */
export function presentCanvasReviewThread(
  thread: ReviewThread,
  viewerId: string,
  avatars: Avatars,
): { root: CanvasRootComment; replies: CanvasReplyComment[] } {
  return {
    root: {
      ...message(thread.root, viewerId, avatars),
      kind: "root",
      buildNumber: thread.buildNumber,
      buildPath: `/repositories/${thread.repositoryId}/prototypes/${thread.prototype.id}?build=${thread.buildNumber}`,
      anchor: thread.anchor,
      resolvedAt: thread.resolvedAt?.toISOString() ?? null,
      resolvedBy: thread.resolvedBy ? author(thread.resolvedBy, avatars) : null,
      activityVersion: thread.activityVersion,
      viewerLastSeenActivityVersion: thread.viewerLastSeenActivityVersion ?? null,
    },
    replies: thread.replies.map((reply) => ({
      ...message(reply, viewerId, avatars),
      kind: "reply",
      rootId: thread.id,
    })),
  }
}
