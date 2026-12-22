import type { Prisma } from "../../../generated/prisma/client.ts"

/**
 * Lists review comments that learning must forget but has not yet confirmed forgetting:
 * deleted comments, and comments removed from learning by a deletion that was undone or
 * that deleted their thread.
 */
export function listDeletedReviewComments(
  database: Pick<Prisma.TransactionClient, "reviewComment">,
  input: { after?: { id: string }; limit?: number } = {},
) {
  const limit = input.limit ?? 100
  return database.reviewComment.findMany({
    where: {
      OR: [{ deletedAt: { not: null } }, { learningRedactionActor: { not: null } }],
      learningRedactedAt: null,
      ...(input.after ? { id: { gt: input.after.id } } : {}),
    },
    orderBy: { id: "asc" },
    take: limit,
    select: {
      publicId: true,
      id: true,
      authorLogin: true,
      learningRedactionActor: true,
      thread: { select: { repositoryId: true } },
    },
  })
}
