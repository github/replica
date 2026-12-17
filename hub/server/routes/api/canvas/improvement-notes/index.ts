import express from "express"
import type { Request, RequestHandler, Response } from "express"

import type { CanvasAuthorization } from "../../../../domains/canvas/authorization/index.ts"
import { noteListMaximum } from "../../../../domains/improvement-notes/constants.ts"
import { ImprovementNoteError } from "../../../../domains/improvement-notes/errors.ts"
import { synchronizeImprovementNote } from "../../../../domains/improvement-notes/synchronize-improvement-note/index.ts"
import type { Prisma, PrismaClient } from "../../../../generated/prisma/client.ts"
import { GitHubProviderRequestError } from "../../../../integrations/github/errors.ts"
import { findCanvasPrototype } from "../../../../repositories/canvas/find-canvas-prototype/index.ts"
import { listImprovementNotes } from "../../../../repositories/improvement-notes/list-improvement-notes/index.ts"
import type { ProductRouteDependencies } from "../../product/types.ts"
import { authorizeCanvasRequest, type CanvasScope } from "../authorize-canvas-request/index.ts"
import { confirmCanvasRead } from "../confirm-canvas-read/index.ts"
import { findCanvasAvatars } from "../find-canvas-avatars/index.ts"
import type { CanvasImprovementNote } from "../contracts.ts"
import { presentCanvasImprovementNote } from "../present-canvas-improvement-note/index.ts"
import { noteBody } from "./constants.ts"

const statuses: Record<ImprovementNoteError["code"], number> = {
  conflict: 409,
  invalid: 422,
  not_found: 404,
  unauthorized: 401,
}

const unregistered = "Hub has not registered a reviewable prototype on this branch."

function fail(response: Response, status: number, error: string) {
  response.status(status).json({ error })
}

function canWrite(scope: CanvasScope) {
  return ["write", "maintain", "admin"].includes(scope.permission)
}

/**
 * Backs up the author's Pick & polish notes from the canvas extension. Reading needs repository
 * read access and returns only the viewer's notes; saving needs write access, as on the Rails Hub.
 */
export function canvasImprovementNoteRoutes(input: {
  load: () => Promise<{ prisma: PrismaClient; authority: CanvasAuthorization }>
  limit: (operation: string, maximum: number) => RequestHandler
  product: Pick<ProductRouteDependencies, "isRepositoryVisible"> & {
    authorizeCanvasMutation: NonNullable<ProductRouteDependencies["authorizeCanvasMutation"]>
  }
}) {
  const router = express.Router({ mergeParams: true })
  const path = "/prototypes/:prototypeId/improvement_notes"

  function handle(
    run: (request: Request, response: Response, scope: CanvasScope) => Promise<void>,
  ): RequestHandler {
    return async (request, response, next) => {
      try {
        const scope = await authorizeCanvasRequest(request, response, input.load, true)
        if (scope) await run(request, response, scope)
      } catch (error) {
        if (error instanceof GitHubProviderRequestError)
          return fail(response, 503, "Repository access could not be verified. Try again.")
        if (!(error instanceof ImprovementNoteError)) return next(error)
        fail(response, statuses[error.code], error.message)
      }
    }
  }

  router.get(
    path,
    handle(async (_request, response, scope) => {
      const { prisma } = await input.load()
      const notes = await listImprovementNotes(
        prisma,
        {
          prototype: { id: scope.prototype!.id },
          authorId: scope.viewer.userId,
        },
        noteListMaximum,
      )
      const avatars = await findCanvasAvatars(prisma, scope, [scope.viewer.userId])
      const viewer = { userId: scope.viewer.userId, canWrite: canWrite(scope) }
      if (!(await confirmCanvasRead(response, prisma, input.product.isRepositoryVisible, scope)))
        return
      response.json({
        notes: notes.map((note) => presentCanvasImprovementNote(note, viewer, avatars)),
      } satisfies { notes: CanvasImprovementNote[] })
    }),
  )

  router.post(
    path,
    input.limit("canvas-improvement-note", 120),
    // Rails's limit: an oversized thread gets a 422 for that note rather than a 413, and a
    // deletion from a client that still resends its whole thread is accepted.
    express.json({ limit: "1600kb", strict: true }),
    handle(async (request, response, scope) => {
      const body = noteBody.safeParse(request.body)
      if (!body.success) return fail(response, 400, "Invalid Canvas request.")
      if (!canWrite(scope))
        return fail(response, 403, "Repository write access is required to save improvement notes.")
      const prototype = scope.prototype!
      if (prototype.registeredAt === null) return fail(response, 404, unregistered)
      const { prisma } = await input.load()
      const { userId, login, name, viewerId } = scope.viewer
      const note = body.data
      const saved = await synchronizeImprovementNote(prisma, {
        prototypeId: prototype.id,
        author: { userId, login, name, canvasId: viewerId },
        note: {
          localId: note.local_id,
          revision: note.revision,
          previousRevision: note.previous_revision,
          ...(note.build_number === undefined ? {} : { buildNumber: note.build_number }),
          body: note.body ?? null,
          anchor: note.anchor,
          status: note.status,
          deleted: note.deleted,
          thread: note.thread ?? null,
        },
        async authorize(transaction: Prisma.TransactionClient) {
          const allowed = await input.product.authorizeCanvasMutation(
            transaction,
            scope.tokenDigest,
            userId,
            scope.repository.id,
            // Write access was read under this revision; a change may have withdrawn it.
            scope.viewer.githubAccessRevision,
          )
          if (!allowed) return false
          const current = await findCanvasPrototype(
            transaction,
            scope.repository.id,
            prototype.canvasId,
          )
          if (current?.id !== prototype.id || current.registeredAt === null)
            throw new ImprovementNoteError("not_found", unregistered)
          return true
        },
      })
      const avatars = await findCanvasAvatars(prisma, scope, [userId])
      response.json(presentCanvasImprovementNote(saved, { userId, canWrite: true }, avatars))
    }),
  )

  return router
}
