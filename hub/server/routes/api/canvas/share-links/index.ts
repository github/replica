import express from "express"
import type { Request, RequestHandler, Response } from "express"
import { z } from "zod"

import type { CanvasAuthorization } from "../../../../domains/canvas/authorization/index.ts"
import { PublicSharingError } from "../../../../domains/public-sharing/errors.ts"
import type {
  HostedSharingApproval,
  PublicSharingService,
  ShareLinkSummary,
} from "../../../../domains/public-sharing/types.ts"
import type { PrismaClient } from "../../../../generated/prisma/client.ts"
import { GitHubProviderRequestError } from "../../../../integrations/github/errors.ts"
import { canWriteRepository } from "../../../../utils/can-write-repository/index.ts"
import { verifyCanvasAccess } from "../../../../repositories/canvas/grants/index.ts"
import { readGitHubRepositoryAccessState } from "../../../../repositories/github-repository-access-states/read-github-repository-access-state/index.ts"
import { authorizeCanvasRequest, type CanvasScope } from "../authorize-canvas-request/index.ts"
import { confirmCanvasRead } from "../confirm-canvas-read/index.ts"
import type { CanvasShareLinkPage } from "../contracts.ts"
import { presentCanvasShareLink } from "../present-canvas-share-link/index.ts"
import { passwordErrorCodes } from "../../public-sharing/respond-public-sharing-error/index.ts"
import type { ProductRouteDependencies } from "../../product/types.ts"
import { createBody, listQuery, pageSize, shareParameter } from "./constants.ts"

type Scope = CanvasScope
interface Context {
  scope: Scope
  prototype: NonNullable<Scope["prototype"]>
  /** Present when hosted sharing approved this request for the connection's GitHub identity. */
  approval?: HostedSharingApproval
}

const errorStatuses: Record<PublicSharingError["code"], number> = {
  disabled: 403,
  forbidden: 403,
  invalid_expiration: 422,
  invalid_label: 422,
  invalid_password: 422,
  not_found: 404,
  not_signed_in: 401,
  password_required: 422,
  policy_changed: 409,
  state_changed: 409,
  unavailable_build: 404,
}
const errorCodes: Partial<Record<PublicSharingError["code"], string>> = {
  ...passwordErrorCodes,
  disabled: "public_sharing_disabled",
  policy_changed: "public_sharing_changed",
  state_changed: "creator_access_changed",
}

function fail(response: Response, status: number, error: string, code?: string) {
  response.status(status).json(code ? { code, error } : { error })
}

function invalid(response: Response) {
  fail(response, 400, "Invalid Canvas request.")
}

/**
 * Serves a prototype's public share links to the canvas extension with its connection token,
 * under the same rules as Hub's Share links page: GitHub write access lists and creates links,
 * write access revokes any link and lesser access revokes the viewer's own.
 */
export function canvasShareLinkRoutes(input: {
  applicationOrigin: string
  load: () => Promise<{ prisma: PrismaClient; authority: CanvasAuthorization }>
  limit: (operation: string, maximum: number) => RequestHandler
  sharing: PublicSharingService
  isRepositoryVisible: ProductRouteDependencies["isRepositoryVisible"]
}) {
  const { sharing } = input
  const router = express.Router({ mergeParams: true })
  const json = express.json({ limit: "4kb", strict: true })
  const mutationLimit = input.limit("canvas-share-link-mutation", 30)

  function present(link: ShareLinkSummary, publicShare: string | undefined) {
    return presentCanvasShareLink(link, {
      application: input.applicationOrigin,
      publicShare,
    })
  }

  function handle(
    require: "write" | "creator",
    run: (request: Request, response: Response, context: Context) => Promise<void>,
  ): RequestHandler {
    return async (request, response, next) => {
      try {
        const { prisma } = await input.load()
        const scope = await authorizeCanvasRequest(request, response, input.load, true)
        if (!scope?.prototype) return
        const prototype = scope.prototype
        const { userId, sessionProvider, externalIdentityId } = scope.viewer
        if (!sharing.hosted && !(await sharing.isEnabled())) {
          throw new PublicSharingError("disabled", "Public sharing is disabled.")
        }
        // Hosted sharing applies the GitHub rules below; local sharing still needs write access.
        if (!sharing.hosted && !canWriteRepository(scope.permission))
          return fail(response, 403, "Repository write access is required to manage share links.")
        const approval = await sharing.hosted?.authorize({
          repositoryId: scope.repository.id,
          prototypeId: prototype.id,
          viewer: { userId, sessionProvider, externalIdentityId },
          // Reuse the live permission the route already read, which avoids a second GitHub call,
          // only while the access revision it was read under is still current.
          async getRepositoryPermission() {
            const { revision } = await readGitHubRepositoryAccessState(prisma)
            if (revision !== scope.viewer.githubAccessRevision) {
              throw new PublicSharingError(
                "policy_changed",
                "Repository access changed. Try again.",
              )
            }
            return scope.permission
          },
          require,
        })
        if (!(await verifyCanvasAccess(prisma, scope.grantId, scope.tokenDigest, new Date())))
          return fail(response, 401, "Canvas connection is no longer active.")
        await run(request, response, { scope, prototype, approval })
      } catch (error) {
        if (error instanceof GitHubProviderRequestError) {
          fail(response, 503, "Repository access could not be verified. Try again.")
          return
        }
        if (!(error instanceof PublicSharingError)) return next(error)
        fail(response, errorStatuses[error.code], error.message, errorCodes[error.code])
      }
    }
  }

  const path = "/prototypes/:prototypeId/share_links"

  router.get(
    path,
    handle("write", async (request, response, { scope, prototype, approval }) => {
      const query = listQuery.safeParse(request.query)
      if (!query.success) return invalid(response)
      let after: { createdAt: Date; id: string } | undefined
      if (query.data.cursor) {
        const [owner, createdAt, id, extra] = Buffer.from(query.data.cursor, "base64url")
          .toString("utf8")
          .split("|")
        const time = z.iso.datetime().safeParse(createdAt)
        if (
          owner !== prototype.id ||
          extra !== undefined ||
          !time.success ||
          !z.uuid().safeParse(id).success
        )
          return fail(response, 400, "The share-link page cursor is invalid.")
        after = { createdAt: new Date(time.data), id: id! }
      }
      // The database reads only active links after the cursor, one more than a page.
      const [links, shareLinkPasswordRequirement, shareableBuilds] = await Promise.all([
        sharing.listLinks(prototype.id, approval, { after, take: pageSize + 1 }),
        sharing.getPasswordRequirement(),
        after
          ? undefined
          : sharing.listShareableBuilds({
              repositoryId: scope.repository.id,
              prototypeId: prototype.id,
            }),
      ])
      const page = links.slice(0, pageSize)
      const last = page.at(-1)
      const hasMore = links.length > pageSize && last !== undefined
      const { prisma } = await input.load()
      if (!(await confirmCanvasRead(response, prisma, input.isRepositoryVisible, scope))) return
      const publicShare = sharing.publicShareOrigin
      response.json({
        publicShareOrigin: publicShare ?? null,
        shareLinkPasswordRequirement,
        ...(shareableBuilds === undefined ? {} : { shareableBuilds }),
        shareLinks: page.map((link) => present(link, publicShare)),
        hasMore,
        nextCursor: hasMore
          ? Buffer.from(`${prototype.id}|${last.createdAt.toISOString()}|${last.id}`).toString(
              "base64url",
            )
          : null,
      } satisfies CanvasShareLinkPage)
    }),
  )

  router.post(
    path,
    mutationLimit,
    json,
    handle("write", async (request, response, { scope, prototype, approval }) => {
      const body = createBody.safeParse(request.body)
      if (!body.success) return fail(response, 422, "Enter valid share-link details.")
      const { build_number, label, expiration, password } = body.data.share_link
      const link = await sharing.createLink({
        repositoryId: scope.repository.id,
        prototypeId: prototype.id,
        buildNumber: build_number,
        createdById: scope.viewer.userId,
        createdByLogin: scope.viewer.login,
        label,
        expiration,
        ...(password === undefined ? {} : { password }),
        actorMembershipId: scope.viewer.membershipId,
        ...(approval ? { approval } : {}),
      })
      const publicShare = sharing.publicShareOrigin
      response.status(201).json({
        ...present(link, publicShare),
        publicShareOrigin: publicShare ?? null,
      })
    }),
  )

  router.delete(
    `${path}/:shareId`,
    mutationLimit,
    handle("creator", async (request, response, { scope, prototype, approval }) => {
      const shareId = shareParameter.safeParse(request.params.shareId)
      if (!shareId.success) return invalid(response)
      const revoked = await sharing.revokeLink({
        repositoryId: scope.repository.id,
        prototypeId: prototype.id,
        publicId: shareId.data,
        actorMembershipId: scope.viewer.membershipId,
        ...(approval ? { approval } : {}),
      })
      if (!revoked) return fail(response, 404, "Active share link not found.")
      response.json({ status: revoked })
    }),
  )

  return router
}
