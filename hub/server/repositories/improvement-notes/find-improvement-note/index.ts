import type { Prisma } from "../../../generated/prisma/client.ts"

/** Finds one author's note by the ID the extension gave it, with its Build number. */
export function findImprovementNote(
  database: Prisma.TransactionClient,
  key: { prototypeId: string; authorId: string; localId: string },
) {
  return database.improvementNote.findUnique({
    where: { prototypeId_authorId_localId: key },
    include: {
      build: { select: { number: true } },
      author: { select: { profile: { select: { login: true, name: true } } } },
    },
  })
}
