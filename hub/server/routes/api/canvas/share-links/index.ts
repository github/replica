import express from "express"
import type { Request, RequestHandler, Response } from "express"
import { z } from "zod"

import type { CanvasAuthorization } from "../../../../domains/canvas/authorization/index.ts"
import { authorizeCanvasReview } from "../../../../domains/canvas/authorize-canvas-review/index.ts"
import { PublicSharingError } from "../../../../domains/public-sharing/errors.ts"
import type {
  HostedSharingApproval,
  PublicSharingService,
  ShareLinkSummary,
} from "../../../../domains/public-sharing/types.ts"
import type { PrismaClient } from "../../../../generated/prisma/client.ts"
import { GitHubProviderRequestError } from "../../../../integrations/github/errors.ts"
import { verifyCanvasAccess } from "../../../../repositories/canvas/grants/index.ts"
import { readGitHubRepositoryAccessState } from "../../../../repositories/github-repository-access-states/read-github-repository-access-state/index.ts"
import type { CanvasShareLink, CanvasShareLinkPage } from "../contracts.ts"
import {
  createBody,
  listQuery,
  pageSize,
  prototypeParameter,
  repositoryParameter,
  shareParameter,
} from "./constants.ts"

type Scope = Extract<Awaited<ReturnType<typeof authorizeCanvasReview>>, { status: "ok" }>["data"]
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
  policy_changed: 409,
  state_changed: 409,
  unavailable_build: 404,
}
const errorCodes: Partial<Record<PublicSharingError["code"], string>> = {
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
}) {
  const { sharing } = input
  const router = express.Router({ mergeParams: true })
  const json = express.json({ limit: "4kb", strict: true })
  const mutationLimit = input.limit("canvas-share-link-mutation", 30)

  function present(link: ShareLinkSummary): CanvasShareLink {
    const exported = link.backend === "export" && sharing.publicShareOrigin
    return {
      id: link.publicId,
      url: exported
        ? new URL(`/s/${link.publicId}`, sharing.publicShareOrigin).href
        : new URL(`/shared/${link.publicId}`, input.applicationOrigin).href,
      buildNumber: link.buildNumber,
      label: link.label,
      expiresAt: link.expiresAt.toISOString(),
      createdAt: link.createdAt.toISOString(),
      createdBy: { login: link.createdByLogin, name: null },
      // Listing already requires write access, which can revoke every link.
      viewerCanRevoke: true,
      status: !link.exportStatus || link.exportStatus === "ready" ? "active" : link.exportStatus,
      hasPassword: link.hasPassword,
    }
  }

  function handle(
    require: "write" | "creator",
    run: (request: Request, response: Response, context: Context) => Promise<void>,
  ): RequestHandler {
    return async (request, response, next) => {
      try {
        response.set("Cache-Control", "private, no-store")
        const repositoryId = repositoryParameter.safeParse(request.params.repositoryId)
        const prototypeId = prototypeParameter.safeParse(request.params.prototypeId)
        if (!repositoryId.success || !prototypeId.success) return invalid(response)
        const header = request.get("Authorization")
        const { prisma, authority } = await input.load()
        const result = await authorizeCanvasReview(
          prisma,
          authority,
          header?.startsWith("Bearer ") ? header.slice(7) : "",
          {
            repositoryId: repositoryId.data,
            prototypeId: prototypeId.data,
            interactive: request.get("X-Replica-Canvas-Activity") === "interactive",
          },
        )
        if (result.status === "unauthorized")
          return fail(response, 401, "Canvas connection is no longer active.")
        if (result.status === "forbidden")
          return fail(response, 403, "Repository access was denied.")
        if (result.status === "hidden" || !result.data.prototype)
          return fail(response, 404, "Canvas repository or prototype was not found.")
        const scope = result.data
        const prototype = result.data.prototype
        const { userId, sessionProvider, externalIdentityId } = scope.viewer
        if (!sharing.hosted && !(await sharing.getSettings()).enabled) {
          throw new PublicSharingError("disabled", "Public sharing is disabled.")
        }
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
    handle("write", async (request, response, { prototype, approval }) => {
      const query = listQuery.safeParse(request.query)
      if (!query.success) return invalid(response)
      let after: { createdAt: number; publicId: string } | undefined
      if (query.data.cursor) {
        const [owner, createdAt, publicId, extra] = Buffer.from(query.data.cursor, "base64url")
          .toString("utf8")
          .split("|")
        const time = z.iso.datetime().safeParse(createdAt)
        if (owner !== prototype.id || extra !== undefined || !time.success || !publicId)
          return fail(response, 400, "The share-link page cursor is invalid.")
        after = { createdAt: Date.parse(time.data), publicId }
      }
      const now = Date.now()
      // A keyset cursor keeps pages stable while links are created, revoked or expire.
      const links = (await sharing.listLinks(prototype.id, approval))
        .filter(
          (link) =>
            (link.revokedAt === null && link.expiresAt.getTime() > now) ||
            link.exportStatus === "revoking",
        )
        .sort(
          (left, right) =>
            right.createdAt.getTime() - left.createdAt.getTime() ||
            right.publicId.localeCompare(left.publicId),
        )
        .filter(
          (link) =>
            !after ||
            link.createdAt.getTime() < after.createdAt ||
            (link.createdAt.getTime() === after.createdAt &&
              link.publicId.localeCompare(after.publicId) < 0),
        )
      const page = links.slice(0, pageSize)
      const last = page.at(-1)
      const hasMore = links.length > page.length && last !== undefined
      response.json({
        shareLinks: page.map(present),
        hasMore,
        nextCursor: hasMore
          ? Buffer.from(
              `${prototype.id}|${last.createdAt.toISOString()}|${last.publicId}`,
            ).toString("base64url")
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
      response.status(201).json(present(link))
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
