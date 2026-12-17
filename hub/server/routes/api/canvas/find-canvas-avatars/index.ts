import { githubReviewId } from "../../../../domains/review-comments/create-review-mention-directory/index.ts"
import type { PrismaClient } from "../../../../generated/prisma/client.ts"
import { reviewPersonKeys } from "../../../../repositories/review-comments/collaboration-queries/index.ts"
import type { CanvasScope } from "../authorize-canvas-request/index.ts"

/**
 * Maps users to avatars by their immutable GitHub user ID, so a renamed login never shows
 * another person's picture. Local repositories have no GitHub users.
 */
export async function findCanvasAvatars(
  database: PrismaClient,
  scope: CanvasScope,
  userIds: Iterable<string>,
): Promise<ReadonlyMap<string, string>> {
  const ids = new Set(userIds)
  if (scope.repository.local || !ids.size) return new Map()
  const keys = await reviewPersonKeys(database, [...ids], false)
  return new Map(
    [...keys].flatMap(([userId, key]) => {
      const githubId = githubReviewId(key)
      return githubId ? [[userId, `https://avatars.githubusercontent.com/u/${githubId}`]] : []
    }),
  )
}
