import type { Prisma } from "../../../generated/prisma/client.ts"

/** Writes a new note or the next revision of an existing one. */
export function saveImprovementNote(
  database: Prisma.TransactionClient,
  existingId: string | null,
  data: Prisma.ImprovementNoteUncheckedCreateInput,
) {
  const include = {
    build: { select: { number: true } },
    author: { select: { profile: { select: { login: true, name: true } } } },
  }
  return existingId
    ? database.improvementNote.update({
        where: { id: existingId },
        data: {
          revision: data.revision,
          status: data.status,
          body: data.body,
          thread: data.thread,
          deletedAt: data.deletedAt,
        },
        include,
      })
    : database.improvementNote.create({ data, include })
}
