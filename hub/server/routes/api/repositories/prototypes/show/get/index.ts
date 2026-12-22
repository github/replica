import type { RequestHandler } from "express"
import { z } from "zod"

import { hashAuthenticationValue } from "../../../../../../domains/authentication/hash-authentication-value/index.ts"
import { PrototypeViewError } from "../../../../../../domains/prototypes/read-prototype-with-introduction/index.ts"
import { sameSitePreviewReaderSetting } from "../../../../../../integrations/express/hub-session-cookie-name/index.ts"
import { readHubSessionCookie } from "../../../../../../integrations/express/read-hub-session-cookie/index.ts"
import { GitHubProviderRequestError } from "../../../../../../integrations/github/errors.ts"
import type { RepositoryPermission } from "../../../../../../integrations/github/read-repository-permission/types.ts"
import type { CurrentSessionDependencies } from "../../../../auth/types.ts"
import { readProductSession } from "../../../../product/read-product-session/index.ts"
import { readProductWithCurrentAuthority } from "../../../../product/read-product-with-current-authority/index.ts"
import { canStartPrototypeSession } from "../../../../product/can-start-prototype-session/index.ts"
import type { WorkspaceProductRouteDependencies } from "../../../../product/types.ts"
import { readHostedSharingCapability } from "../../../../public-sharing/read-hosted-sharing-capability/index.ts"
import type { PublicSharingRouteDependencies } from "../../../../public-sharing/types.ts"
import type { findPrototypeDetail } from "../../../../../../repositories/prototype-index/find-prototype-detail/index.ts"
import { respondReviewError } from "../../../../review-comments/respond-review-error/index.ts"

type PrototypeDetail = NonNullable<Awaited<ReturnType<typeof findPrototypeDetail>>>

function responseBody(
  detail: PrototypeDetail,
  showPrototypeInfo: boolean,
  branch: { canBranch?: true },
  sharing: { canManageShareLinks?: boolean },
  canDelete = false,
) {
  return {
    ...detail,
    prototype: {
      ...detail.prototype,
      canEdit: true,
      ...sharing,
      ...(canDelete ? { canDelete } : {}),
    },
    showPrototypeInfo,
    ...branch,
  }
}

const querySchema = z
  .object({
    build: z
      .string()
      .regex(/^[1-9]\d*$/)
      .optional(),
    view: z.enum(["gallery", "list", "minimized"]).optional(),
    from: z.literal("inbox").optional(),
  })
  .strict()

export function get(
  session: CurrentSessionDependencies,
  product: WorkspaceProductRouteDependencies,
  hosted?: PublicSharingRouteDependencies["hosted"],
): RequestHandler {
  return async (request, response, next) => {
    try {
      const cookie = readHubSessionCookie(request)
      const initial = await readProductSession(cookie, session)
      if (!cookie || !initial) {
        response.status(401).json({ error: "Sign in to continue." })
        return
      }

      const repositoryId = z.uuid().safeParse(request.params.repositoryId)
      const prototypeId = z.uuid().safeParse(request.params.prototypeId)
      if (!repositoryId.success || !prototypeId.success) {
        response.status(400).json({ error: "Enter a valid prototype address." })
        return
      }

      const query = querySchema.safeParse(request.query)
      if (!query.success) {
        const status = Object.hasOwn(request.query, "build") ? 404 : 400
        response.status(status).json({
          error:
            status === 404 ? "Successful Build not found." : "The prototype request is invalid.",
        })
        return
      }
      const buildNumber = query.data.build ? Number(query.data.build) : undefined
      if (buildNumber !== undefined && !Number.isSafeInteger(buildNumber)) {
        response.status(404).json({ error: "Successful Build not found." })
        return
      }
      async function readPrototype(
        viewer: NonNullable<typeof initial>,
        sessionCookie: string,
        repository: string,
        prototype: string,
        { from, view }: z.infer<typeof querySchema>,
      ): Promise<
        | { status: 401 | 404; error: string }
        | {
            detail: PrototypeDetail
            showPrototypeInfo: boolean
            branch: { canBranch?: true }
            recorded: boolean
          }
      > {
        const eligibility =
          viewer.sessionProvider !== "local"
            ? await readProductWithCurrentAuthority(viewer, sessionCookie, session, (current) =>
                canStartPrototypeSession(product, current, repository),
              )
            : { result: false }
        if (!eligibility) return { status: 401, error: "Sign in to continue." }
        const branch = eligibility.result ? { canBranch: true as const } : {}
        if (from && product.authorizeReviewAccess) {
          const access = await product.authorizeReviewAccess(repository, {
            ...viewer,
            sessionDigest: hashAuthenticationValue(sessionCookie),
          })
          if (!access.canView) return { status: 404, error: "Review access is not available." }
        }

        // With a same-site reader, only a request known to come from Hub may record the introduction.
        const mayRecordIntroduction =
          request.app.get(sameSitePreviewReaderSetting) !== true ||
          request.get("sec-fetch-site") === "same-origin"
        if (mayRecordIntroduction && view !== "minimized" && !from && request.method === "GET") {
          let prepared: { detail: PrototypeDetail; showPrototypeInfo: boolean } | undefined
          await product.readPrototypeWithIntroduction(
            {
              buildNumber,
              membershipId: viewer.membershipId,
              prototypeId: prototype,
              repositoryId: repository,
              sessionDigest: hashAuthenticationValue(sessionCookie),
              userId: viewer.userId,
            },
            // Serializing here keeps a failure inside the transaction, so it undoes the introduction.
            // The written body adds the share-link fields once that check settles.
            (detail, showPrototypeInfo) => {
              prepared = { detail, showPrototypeInfo }
              return JSON.stringify(responseBody(detail, showPrototypeInfo, branch, {}))
            },
          )
          if (!prepared) throw new Error("The prototype view was not prepared.")
          return { ...prepared, branch, recorded: true }
        }

        const read = await readProductWithCurrentAuthority(
          viewer,
          sessionCookie,
          session,
          (current) => product.findPrototypeDetail(current, repository, prototype, buildNumber),
        )
        if (!read) return { status: 401, error: "Sign in to continue." }
        const detail = read.result
        if (!detail || (buildNumber !== undefined && !detail.selectedBuild))
          return { status: 404, error: "Prototype or successful Build not found." }
        return { detail, showPrototypeInfo: false, branch, recorded: false }
      }

      // The share-link check waits on GitHub, so it runs beside the reads. The response still waits
      // for it, and an error from it still wins, as when it ran first.
      let permission: Promise<RepositoryPermission | null> | undefined
      const readPermission = product.getVerifiedRepositoryPermission?.bind(product)
      const readPermissionOnce = readPermission
        ? () => (permission ??= readPermission(initial, repositoryId.data))
        : undefined
      const [shared, read, deletable] = await Promise.allSettled([
        readHostedSharingCapability({
          cookie,
          initial,
          session,
          product,
          hosted,
          repositoryId: repositoryId.data,
          prototypeId: prototypeId.data,
          readPermission: readPermissionOnce,
        }),
        readPrototype(initial, cookie, repositoryId.data, prototypeId.data, query.data),
        // Offering deletion is a hint; the delete request rechecks authority itself.
        product
          .canDeletePrototype?.(initial, repositoryId.data, prototypeId.data, readPermissionOnce)
          .catch((error: unknown) => {
            if (error instanceof GitHubProviderRequestError) return false
            throw error
          }) ?? false,
      ])
      if (shared.status === "rejected") throw shared.reason
      if (read.status === "rejected") throw read.reason
      if (deletable.status === "rejected") throw deletable.reason
      const outcome = read.value
      if ("error" in outcome) {
        response.status(outcome.status).json({ error: outcome.error })
        return
      }
      // The detail may have been read before the share-link check settled, so check current
      // authority again before returning it.
      const current = await readProductWithCurrentAuthority(initial, cookie, session, (viewer) =>
        product.isRepositoryVisible(viewer, repositoryId.data),
      )
      if (!current) {
        response.status(401).json({ error: "Sign in to continue." })
        return
      }
      if (!current.result) {
        response.status(404).json({ error: "Prototype or successful Build not found." })
        return
      }
      const body = responseBody(
        outcome.detail,
        outcome.showPrototypeInfo,
        outcome.branch,
        shared.value,
        deletable.value,
      )
      if (!outcome.recorded) {
        response.json(body)
        return
      }
      const serialized = JSON.stringify(body)
      // Avoid conditional 304 responses after the introduction has been recorded.
      response.setHeader("Content-Type", "application/json; charset=utf-8")
      response.setHeader("Content-Length", Buffer.byteLength(serialized))
      response.end(serialized)
    } catch (error) {
      if (error instanceof PrototypeViewError) {
        response.status(error.code === "not_signed_in" ? 401 : 404).json({ error: error.message })
        return
      }
      if (error instanceof GitHubProviderRequestError) {
        response.status(503).json({ error: "Hub could not check GitHub repository permissions." })
        return
      }
      if (!respondReviewError(error, response)) next(error)
    }
  }
}
