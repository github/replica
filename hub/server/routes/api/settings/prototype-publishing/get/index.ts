import type { RequestHandler } from "express"

import { readHubSessionCookie } from "../../../../../integrations/express/read-hub-session-cookie/index.ts"
import type { CurrentSessionDependencies } from "../../../auth/types.ts"
import { readProductSession } from "../../../product/read-product-session/index.ts"
import type { WorkspaceProductRouteDependencies } from "../../../product/types.ts"

export function get(
  session: CurrentSessionDependencies,
  publishing: NonNullable<WorkspaceProductRouteDependencies["privatePreviewPublishing"]>,
): RequestHandler {
  return async (request, response, next) => {
    try {
      const current = await readProductSession(readHubSessionCookie(request), session)
      if (!current) {
        response.status(401).json({ error: "Sign in to continue." })
        return
      }
      if (current.role !== "ADMINISTRATOR") {
        response.json({ canAdminister: false, available: false, repositories: [] })
        return
      }
      if (!publishing.available) {
        response.json({ canAdminister: true, available: false, repositories: [] })
        return
      }
      const repositories = await publishing.list()
      response.json({
        canAdminister: true,
        available: true,
        repositories: repositories.map((repository) => ({
          id: repository.id,
          nameWithOwner: repository.nameWithOwner,
          enabled: repository.enabled,
          lastPublishedAt: repository.lastPublishedAt?.toISOString() ?? null,
        })),
      })
    } catch (error) {
      next(error)
    }
  }
}
