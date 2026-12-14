import type { RequestHandler } from "express"
import { z } from "zod"

import { hashAuthenticationValue } from "../../../../../domains/authentication/hash-authentication-value/index.ts"
import { readHubSessionCookie } from "../../../../../integrations/express/read-hub-session-cookie/index.ts"
import type { CurrentSessionDependencies } from "../../../auth/types.ts"
import { readProductSession } from "../../../product/read-product-session/index.ts"
import type { WorkspaceProductRouteDependencies } from "../../../product/types.ts"
import { bodySchema, deniedMessage } from "./constants.ts"

export function patch(
  session: CurrentSessionDependencies,
  publishing: NonNullable<WorkspaceProductRouteDependencies["privatePreviewPublishing"]>,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const cookie = readHubSessionCookie(request)
      const initial = await readProductSession(cookie, session)
      if (!cookie || !initial) {
        response.status(401).json({ error: "Sign in to continue." })
        return
      }
      if (initial.role !== "ADMINISTRATOR") {
        response.status(403).json({ error: deniedMessage })
        return
      }
      const repositoryId = z.uuid().safeParse(request.params.repositoryId)
      const body = bodySchema.safeParse(request.body)
      if (!repositoryId.success || !body.success) {
        response.status(422).json({ error: "Choose a repository and turn publishing on or off." })
        return
      }
      if (!publishing.available) {
        response.status(409).json({
          error: "This Hub does not publish Builds to the private prototype service.",
        })
        return
      }
      const { enabled } = body.data
      // The change locks and rechecks this session, so a demotion during the request can't apply it.
      const result = await publishing.change({
        repositoryId: repositoryId.data,
        enabled,
        actorMembershipId: initial.membershipId,
        sessionDigest: hashAuthenticationValue(cookie),
      })
      if (result === "forbidden") {
        response.status(403).json({ error: deniedMessage })
        return
      }
      if (result === "not_found") {
        response.status(404).json({ error: "This repository is no longer connected to Hub." })
        return
      }
      response.json({
        notice: enabled
          ? "Publishing is on. The next Build from this repository will be published."
          : "Publishing is off. Builds that are already published stay available.",
      })
    } catch (error) {
      next(error)
    }
  }
}
