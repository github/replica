import type { Prisma } from "../../../generated/prisma/client.ts"

/** Lists notes on the matching prototypes, newest first, optionally only one author's. */
export function listImprovementNotes(
  database: Prisma.TransactionClient,
  where: { prototype: Prisma.PrototypeWhereInput; authorId?: string },
) {
  return database.improvementNote.findMany({
    where: {
      prototype: where.prototype,
      ...(where.authorId ? { authorId: where.authorId } : {}),
    },
    include: {
      build: { select: { number: true } },
      author: { select: { profile: { select: { login: true, name: true } } } },
      prototype: { select: { id: true, canvasId: true, name: true, branchName: true } },
    },
    orderBy: [{ createdAt: "desc" }, { publicId: "desc" }],
  })
}
