import type { Request, RequestHandler } from "express"

import type { ReviewMutationScope } from "../../../../domains/review-comments/types.ts"
import type { CurrentSessionDependencies } from "../../auth/types.ts"
import type { ReviewRouteDependencies } from "../../product/types.ts"
import { readReviewIdentifiers } from "../read-review-identifiers/index.ts"
import { readReviewSession } from "../read-review-session/index.ts"
import { requireReviewAccess } from "../require-review-access/index.ts"
import { respondReviewError } from "../respond-review-error/index.ts"

export function handleReviewRequest<Result>(
  session: CurrentSessionDependencies,
  review: ReviewRouteDependencies,
  permission: "view" | "change",
  run: (
    input: ReviewMutationScope,
    request: Request,
    signal?: AbortSignal,
  ) => Promise<Result | null>,
  status = 200,
  cancelOnDisconnect = false,
): RequestHandler {
  return async (request, response, next) => {
    const cancellation = cancelOnDisconnect ? new AbortController() : undefined
    const signal = cancellation?.signal
    function cancel() {
      cancellation?.abort()
    }
    if (cancellation) response.once("close", cancel)
    try {
      if (cancellation && response.destroyed) return
      const actor = await readReviewSession(request, session)
      signal?.throwIfAborted()
      if (!actor) {
        response.status(401).json({ error: "Sign in to continue." })
        return
      }
      const identifiers = readReviewIdentifiers(request, ["repositoryId", "prototypeId"])
      if (!identifiers) {
        response.status(400).json({ error: "Enter a valid review address." })
        return
      }
      if (
        !(await requireReviewAccess(
          response,
          review,
          identifiers.repositoryId,
          actor,
          permission,
          signal,
        ))
      )
        return
      const result = await run(
        { ...identifiers, sessionDigest: actor.sessionDigest, actor },
        request,
        signal,
      )
      signal?.throwIfAborted()
      if (result === null) {
        response.status(400).json({ error: "The review request is invalid." })
        return
      }
      if (permission === "view") {
        const current = await readReviewSession(request, session)
        signal?.throwIfAborted()
        if (!current || current.userId !== actor.userId) {
          response.status(401).json({ error: "Sign in to continue." })
          return
        }
        if (
          !(await requireReviewAccess(
            response,
            review,
            identifiers.repositoryId,
            current,
            "view",
            signal,
          ))
        )
          return
      }
      response.status(status).json(result)
    } catch (error) {
      if (cancellation && response.destroyed) return
      if (!respondReviewError(error, response)) next(error)
    } finally {
      if (cancellation) response.off("close", cancel)
    }
  }
}
