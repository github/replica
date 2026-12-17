import type { RequestHandler } from "express"

import {
  readTemplateManifest,
  TemplateManifestUnavailable,
} from "../../../../../domains/build-preview/read-template-manifest/index.ts"
import { GitHubProviderRequestError } from "../../../../../integrations/github/errors.ts"
import { authorizeCanvasReview } from "../../../../../domains/canvas/authorize-canvas-review/index.ts"
import { authorizeCanvasRequest } from "../../authorize-canvas-request/index.ts"
import { confirmCanvasRead } from "../../confirm-canvas-read/index.ts"
import type { CanvasTemplateCatalog } from "../../contracts.ts"
import { catalog, querySchema } from "./constants.ts"
import type { CanvasTemplateDependencies } from "./types.ts"

export function get(dependencies: CanvasTemplateDependencies): RequestHandler {
  return async (request, response, next) => {
    try {
      const { prisma, authority } = await dependencies.load()
      const scope = await authorizeCanvasRequest(
        request,
        response,
        () => Promise.resolve({ prisma, authority }),
        false,
      )
      if (!scope) return
      const query = querySchema.safeParse(request.query)
      if (!query.success) {
        response.status(400).json({ error: "Invalid Canvas request." })
        return
      }
      if (
        query.data.repository_github_id !== undefined &&
        query.data.repository_github_id !== String(scope.repository.canvasId)
      ) {
        response.status(404).json({ error: "Canvas repository or prototype was not found." })
        return
      }
      const snapshot = await dependencies.findBuild(scope.viewer, scope.repository.id)
      if (!snapshot) {
        response.status(404).json({ error: "Canvas repository or prototype was not found." })
        return
      }
      const manifest = snapshot.build?.artifacts.find(({ path }) => path === "templates.json")
      const entries = await readTemplateManifest(manifest, dependencies.storage)
      // Recheck the full Canvas authority, including ended Hub sessions, after the storage read.
      const header = request.get("Authorization")
      const current = await authorizeCanvasReview(
        prisma,
        authority,
        header?.startsWith("Bearer ") ? header.slice(7) : "",
        { interactive: false },
      )
      if (current.status === "forbidden") {
        response.status(403).json({ error: "Repository access was denied." })
        return
      }
      if (current.status !== "ok" || current.data.grantId !== scope.grantId) {
        response.status(401).json({ error: "Canvas connection is no longer active." })
        return
      }
      if (!(await confirmCanvasRead(response, prisma, dependencies.isRepositoryVisible, scope)))
        return
      response.json({
        templates: [
          { id: "default", name: "Default", route: "/" },
          ...entries.map(({ id, name, path }) => ({ id, name, route: path })),
        ],
        ...catalog,
      } satisfies CanvasTemplateCatalog)
    } catch (error) {
      if (error instanceof TemplateManifestUnavailable) {
        response.status(503).json({
          error:
            "Hub could not read templates.json from the latest successful default-branch Build. Try again.",
        })
        return
      }
      if (error instanceof GitHubProviderRequestError) {
        response.status(503).json({ error: "Repository access could not be verified. Try again." })
        return
      }
      next(error)
    }
  }
}
