import { randomUUID } from "node:crypto"

import type { PrismaClient } from "../../../generated/prisma/client.ts"
import { lockGitHubRepositoryAccessState } from "../../../repositories/github-repository-access-states/lock-github-repository-access-state/index.ts"
import { captureRepositoryReviewSnapshotRecords } from "../../../repositories/review-comments/capture-repository-review-snapshot/index.ts"
import { ReviewCommentError } from "../errors.ts"
import type { StoredReviewThread } from "../../../repositories/review-comments/types.ts"
import { isHiddenReviewThread, removeAnchorText } from "../project-review-thread/index.ts"
import { serializeReviewThread } from "../serialize-review-thread/index.ts"
import type { RepositoryReviewSnapshot, ReviewMessage } from "../types.ts"

/**
 * Learning and decision snapshots treat every message a deletion removed from learning as
 * deleted, including messages restored by Undo and replies in a deleted thread.
 */
function serializeForLearning(stored: StoredReviewThread) {
  const thread = serializeReviewThread(stored)
  const forgotten = new Map(
    stored.comments.map((comment) => [
      comment.id,
      comment.learningRedactionActor !== null ? comment.updatedAt : null,
    ]),
  )
  const hiddenAt = isHiddenReviewThread(thread) ? thread.root.deletedAt : null
  function present(message: ReviewMessage): ReviewMessage {
    const deletedAt = message.deletedAt ?? hiddenAt ?? forgotten.get(message.storageId) ?? null
    return { ...message, body: deletedAt ? null : message.body, deletedAt, undoExpiresAt: null }
  }
  const root = present(thread.root)
  return {
    ...thread,
    anchor: root.deletedAt ? removeAnchorText(thread.anchor) : thread.anchor,
    root,
    replies: thread.replies.map(present),
  }
}

export async function captureRepositoryReviewSnapshot(
  database: Pick<PrismaClient, "$transaction">,
  repositoryId: string,
  capturedAt = new Date(),
): Promise<RepositoryReviewSnapshot> {
  const records = await database.$transaction(
    async (transaction) => {
      // Order snapshot capture against activation while keeping one review snapshot.
      const { scopingActivatedAt } = await lockGitHubRepositoryAccessState(transaction)
      return captureRepositoryReviewSnapshotRecords(
        transaction,
        repositoryId,
        scopingActivatedAt !== null,
      )
    },
    { isolationLevel: "RepeatableRead" },
  )
  if (!records) throw new ReviewCommentError("not_found", "Repository not found.")
  return {
    snapshotId: randomUUID(),
    capturedAt,
    repository: records.repository,
    threads: records.threads.map(serializeForLearning),
  }
}
