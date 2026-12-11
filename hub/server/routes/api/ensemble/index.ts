import type { Express } from "express"

import { requireOrigin } from "../../../integrations/express/require-origin/index.ts"
import { get as handleEnsembleSessionsGet } from "./sessions/get/index.ts"
import { post as handleEnsembleSessionsPost } from "./sessions/post/index.ts"
import { get as handleEnsembleSessionGet } from "./sessions/show/get/index.ts"
import { post as handleEnsembleDecisionPost } from "./sessions/proposals/decision/post/index.ts"
import { post as handleEnsembleVersionPost } from "./sessions/versions/post/index.ts"
import { post as handleEnsembleApprovalPost } from "./sessions/versions/approval/post/index.ts"
import type { MountedEnsembleDependencies } from "./types.ts"

/** Registers the Ensemble API. It is called only when Ensemble is enabled. */
export function mountEnsembleRoutes(app: Express, dependencies: MountedEnsembleDependencies) {
  const path = "/api/repositories/:repositoryId/ensemble/sessions"
  // Request bodies are parsed by Hub's shared JSON middleware; each handler validates its own.
  const mutation = [requireOrigin(dependencies.applicationOrigin)]
  app.get(path, handleEnsembleSessionsGet(dependencies))
  app.post(path, ...mutation, handleEnsembleSessionsPost(dependencies))
  app.get(`${path}/:sessionId`, handleEnsembleSessionGet(dependencies))
  app.post(
    `${path}/:sessionId/proposals/:artifactId/decision`,
    ...mutation,
    handleEnsembleDecisionPost(dependencies),
  )
  app.post(`${path}/:sessionId/versions`, ...mutation, handleEnsembleVersionPost(dependencies))
  app.post(
    `${path}/:sessionId/versions/:artifactId/approval`,
    ...mutation,
    handleEnsembleApprovalPost(dependencies),
  )
}
