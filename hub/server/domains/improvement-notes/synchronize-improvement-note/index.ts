import { isDeepStrictEqual } from "node:util"

import { Prisma, type PrismaClient } from "../../../generated/prisma/client.ts"
import { classifyPrismaTransactionError } from "../../../integrations/prisma/classify-transaction-error/index.ts"
import { findImprovementNote } from "../../../repositories/improvement-notes/find-improvement-note/index.ts"
import { findNoteBuild } from "../../../repositories/improvement-notes/find-note-build/index.ts"
import { saveImprovementNote } from "../../../repositories/improvement-notes/save-improvement-note/index.ts"
import { runWithBoundedRetries } from "../../identity/run-with-bounded-retries/index.ts"
import { ReviewCommentError } from "../../review-comments/errors.ts"
import { parseReviewAnchor } from "../../review-comments/parse-review-anchor/index.ts"
import { bodyMaximumBytes, noteStatuses, uuidPattern } from "../constants.ts"
import { ImprovementNoteError } from "../errors.ts"
import { isValidNoteText } from "../is-valid-note-text/index.ts"
import { validateImprovementThread } from "../validate-improvement-thread/index.ts"

export interface ImprovementNoteRevision {
  localId: string
  revision: number
  previousRevision: number
  buildNumber?: number
  body: string | null
  anchor: unknown
  status: string
  deleted: boolean
  thread: unknown
}

function conflict(message: string): never {
  throw new ImprovementNoteError("conflict", message)
}

/**
 * Saves one complete revision the extension sent, as the Rails Hub did: a retry of the saved
 * revision is accepted unchanged, a stale or diverging revision conflicts, a note's target and
 * Build never change, and a deleted note keeps a tombstone and cannot return.
 */
export async function synchronizeImprovementNote(
  database: Pick<PrismaClient, "$transaction">,
  input: {
    prototypeId: string
    author: { userId: string; login: string; name: string | null; canvasId: number }
    note: ImprovementNoteRevision
    authorize: (transaction: Prisma.TransactionClient) => Promise<boolean>
  },
) {
  const { note, author } = input
  if (!uuidPattern.test(note.localId))
    throw new ImprovementNoteError("invalid", "local_id must be a UUID.")
  if (!noteStatuses.includes(note.status as (typeof noteStatuses)[number]))
    throw new ImprovementNoteError("invalid", "Choose a valid note status.")
  if (
    !note.deleted &&
    (typeof note.body !== "string" ||
      !isValidNoteText(note.body) ||
      Buffer.byteLength(note.body, "utf8") > bodyMaximumBytes)
  )
    throw new ImprovementNoteError(
      "invalid",
      "The note body must be nonblank text of 10000 bytes or fewer, without hidden control characters.",
    )
  let anchor: Prisma.InputJsonValue
  try {
    anchor = parseReviewAnchor(note.anchor) as unknown as Prisma.InputJsonValue
  } catch (error) {
    if (error instanceof ReviewCommentError)
      throw new ImprovementNoteError("invalid", error.message)
    throw error
  }
  const body = note.deleted ? null : note.body
  function operation() {
    return database.$transaction(
      async (transaction) => {
        if (!(await input.authorize(transaction)))
          throw new ImprovementNoteError("unauthorized", "Canvas connection is no longer active.")
        const key = {
          prototypeId: input.prototypeId,
          authorId: author.userId,
          localId: note.localId,
        }
        const saved = await findImprovementNote(transaction, key)
        if (saved) {
          if (!isDeepStrictEqual(saved.anchor, anchor))
            conflict("A saved note's target cannot change.")
          if (note.buildNumber !== undefined && note.buildNumber !== saved.build.number)
            conflict("A saved note's Build cannot change.")
          if (note.revision < saved.revision) conflict("The Hub note has a newer revision.")
          if (note.revision === saved.revision) {
            const same =
              saved.body === body &&
              saved.status === note.status &&
              (saved.deletedAt !== null) === note.deleted &&
              isDeepStrictEqual(saved.thread, note.deleted ? null : note.thread)
            if (!same) conflict("This note revision has different content.")
            return saved
          }
          if (saved.deletedAt) conflict("A deleted note cannot be restored.")
          // The original request is read-only; only deletion clears it.
          if (!note.deleted && body !== saved.body)
            throw new ImprovementNoteError("invalid", "A saved note's request cannot change.")
        }
        if (note.previousRevision !== (saved?.revision ?? 0))
          conflict("The Hub note changed since its last synchronization.")
        const build = saved
          ? null
          : note.buildNumber === undefined
            ? null
            : await findNoteBuild(transaction, input.prototypeId, note.buildNumber)
        if (!saved && !build)
          throw new ImprovementNoteError("not_found", "Successful Build not found.")
        const thread = note.deleted
          ? null
          : validateImprovementThread({
              thread: note.thread,
              localId: note.localId,
              status: note.status,
              ownerId: author.canvasId,
              previous: saved?.thread ?? null,
            })
        return saveImprovementNote(transaction, saved?.id ?? null, {
          prototypeId: input.prototypeId,
          buildId: build?.id ?? saved!.buildId,
          authorId: author.userId,
          authorLogin: author.login,
          authorName: author.name,
          localId: note.localId,
          revision: note.revision,
          status: note.status,
          body,
          anchor,
          thread: thread ? (thread as Prisma.InputJsonValue) : Prisma.DbNull,
          ...(note.deleted ? { deletedAt: new Date() } : {}),
        })
      },
      { isolationLevel: "Serializable" },
    )
  }
  try {
    return await runWithBoundedRetries(
      operation,
      (error) => classifyPrismaTransactionError(error) === "retryable",
    )
  } catch (error) {
    if (classifyPrismaTransactionError(error) === "retryable")
      conflict("The note changed at the same time. Try again.")
    throw error
  }
}
