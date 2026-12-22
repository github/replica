import type { Prisma } from "../../generated/prisma/client.ts"

export const reviewThreadInclude = {
  prototype: { select: { id: true, name: true, branchName: true } },
  build: { select: { number: true } },
  comments: { orderBy: { publicId: "asc" } },
  resolutionEvents: { orderBy: { sequence: "asc" } },
} satisfies Prisma.ReviewThreadInclude

export type StoredReviewThread = Prisma.ReviewThreadGetPayload<{
  include: typeof reviewThreadInclude
}>

export type ReviewPersistenceFailure =
  | "activity_full"
  | "activity_too_large"
  | "collection_full"
  | "collection_too_large"
  | "comment_deleted"
  | "comment_forbidden"
  | "comment_not_found"
  | "conflict"
  | "repository_not_found"
  | "session_invalid"
  | "thread_closed"
  | "thread_deleted"
  | "thread_not_found"
  | "undo_expired"
  | "build_not_found"
  | "prototype_not_found"

export type ReviewPersistenceResult<T> =
  { ok: true; value: T } | { ok: false; reason: ReviewPersistenceFailure }
