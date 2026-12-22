import type { Prisma, PrismaClient } from "../../../generated/prisma/client.ts"

function removeAnchorText(anchor: Prisma.JsonValue): Prisma.InputJsonValue | null {
  if (!anchor || typeof anchor !== "object" || Array.isArray(anchor)) return null
  if (anchor.kind === "element") return { ...anchor, accessibleName: "", selectedText: "" }
  if (anchor.kind === "area") return { ...anchor, elements: [] }
  return null
}

/**
 * Erases the text of deleted review comments whose Undo has ended. A deleted thread also
 * loses its replies' text and the page text saved with its anchor. Records stay, so reply
 * placeholders and existing references keep working. A comment restored before this runs
 * is left alone. Returns how many deleted comments were erased.
 */
export async function purgeExpiredReviewComments(
  database: Pick<PrismaClient, "$transaction" | "reviewComment">,
  now: Date,
  limit = 100,
) {
  const expired = { deletedAt: { not: null }, undoExpiresAt: { lte: now } } as const
  let purged = 0
  for (;;) {
    const comments = await database.reviewComment.findMany({
      where: {
        ...expired,
        OR: [{ body: { not: "" } }, { mentions: { some: {} } }, { reactions: { some: {} } }],
      },
      orderBy: { undoExpiresAt: "asc" },
      take: limit,
      select: { id: true, rootId: true, threadId: true },
    })
    for (const comment of comments) {
      const erased = await database.$transaction(async (transaction) => {
        const updated = await transaction.reviewComment.updateMany({
          where: { id: comment.id, ...expired },
          data: { body: "" },
        })
        if (updated.count !== 1) return false
        const ids = [comment.id]
        if (comment.rootId === null) {
          // Live replies of an erased thread are deleted with it so their empty text stays valid.
          await transaction.reviewComment.updateMany({
            where: { rootId: comment.id, deletedAt: null },
            data: { body: "", deletedAt: new Date() },
          })
          await transaction.reviewComment.updateMany({
            where: { rootId: comment.id },
            data: { body: "" },
          })
          const replies = await transaction.reviewComment.findMany({
            where: { rootId: comment.id },
            select: { id: true },
          })
          ids.push(...replies.map(({ id }) => id))
          const thread = await transaction.reviewThread.findUniqueOrThrow({
            where: { id: comment.threadId },
            select: { anchor: true },
          })
          const anchor = removeAnchorText(thread.anchor)
          if (anchor) {
            // Erasing text is not review activity, so the thread's versions stay unchanged.
            await transaction.reviewThread.update({
              where: { id: comment.threadId },
              data: { anchor },
            })
          }
        }
        await transaction.reviewMention.deleteMany({ where: { commentId: { in: ids } } })
        await transaction.reviewReaction.deleteMany({ where: { commentId: { in: ids } } })
        return true
      })
      if (erased) purged++
    }
    if (comments.length < limit) return purged
  }
}
