import express from "express"
import type { Request, RequestHandler, Response } from "express"
import { z } from "zod"

import {
  createCanvasAuthorization,
  type GetCanvasRepositoryPermission,
} from "../../../domains/canvas/authorization/index.ts"
import { createCanvasConnections } from "../../../domains/canvas/connections/index.ts"
import { canvasDigest, userCodePattern } from "../../../domains/canvas/credentials/index.ts"
import { createCanvasPairings } from "../../../domains/canvas/pairings/index.ts"
import { requireOrigin } from "../../../integrations/express/require-origin/index.ts"
import { readHubSessionCookie } from "../../../integrations/express/read-hub-session-cookie/index.ts"
import { GitHubProviderRequestError } from "../../../integrations/github/errors.ts"
import { DecisionModelError } from "../../../domains/decision-model/errors.ts"
import { reserveAuthenticationRateLimit } from "../../../repositories/authentication-rate-limits/reserve-authentication-rate-limit/index.ts"
import { post as handleAgentVisualCriticPost } from "./decision-model/evaluations/post/index.ts"
import type { AgentVisualCriticRouteDependencies } from "./decision-model/types.ts"
import type { WorkspaceProductRouteDependencies } from "../product/types.ts"
import type { ArtifactStorage } from "../../../domains/artifacts/create-artifact-storage/types.ts"
import { get as handleTemplatesGet } from "./templates/get/index.ts"
import { canvasReviewRoutes } from "./review-comments/index.ts"
import { canvasShareLinkRoutes } from "./share-links/index.ts"
import { canvasImprovementNoteRoutes } from "./improvement-notes/index.ts"
import { confirmCanvasRead } from "./confirm-canvas-read/index.ts"
import { authorizeCanvasRequest } from "./authorize-canvas-request/index.ts"
import type { CanvasRecall } from "./contracts.ts"
import { recallCanvasLearnings } from "../../../domains/canvas/recall-canvas-learnings/index.ts"
import type { AgentConnectionRouteDependencies } from "../../agent-connections/types.ts"
import type { PublicSharingService } from "../../../domains/public-sharing/types.ts"

const startSchema = z
  .object({
    repository: z
      .string()
      .max(255)
      .regex(/^[^/\s]+\/[^/\s]+$/u),
    renewable: z.boolean().optional(),
  })
  .strict()
const pollSchema = z.object({ device_code: z.string().max(200) }).strict()
const renewalSchema = z.object({ refresh_token: z.string().max(200) }).strict()
const scope = {
  repository_github_id: z
    .string()
    .regex(/^[1-9]\d{0,15}$/)
    .optional(),
}
const connectionQuery = z.object(scope).strict()
const prototypeQuery = z.object({ ...scope, branch: z.string().trim().min(1).max(255) }).strict()

function shareLinkExpirations(maximumDays: 1 | 7 | 30) {
  return [
    "one_day",
    ...(maximumDays >= 7 ? ["seven_days"] : []),
    ...(maximumDays >= 30 ? ["thirty_days"] : []),
  ]
}

function unavailable(_request: Request, response: Response) {
  response.status(405).json({ error: "This Canvas action is not available." })
}

function accessToken(request: Request) {
  const header = request.get("Authorization")
  return header?.startsWith("Bearer ") ? header.slice(7) : ""
}

function client(request: Request) {
  return canvasDigest(request.ip ?? "unknown")
}

function status(response: Response, code: number, error: string) {
  response.status(code).json({ error })
}

function badRequest(response: Response) {
  status(response, 400, "Invalid Canvas request.")
}

function browserSessionRequired(response: Response) {
  status(response, 401, "Sign in to continue.")
}

function scopedResult(
  response: Response,
  result:
    | { status: "ok"; data: unknown }
    | { status: "rate_limited"; retryAfter: number }
    | { status: "activity" | "unauthorized" | "hidden" | "forbidden" | "excluded" },
) {
  switch (result.status) {
    case "ok":
      response.json(result.data)
      break
    case "activity":
      response.status(204).end()
      break
    case "unauthorized":
      status(response, 401, "Canvas connection is no longer active.")
      break
    case "rate_limited":
      response.set("Retry-After", String(result.retryAfter))
      status(response, 429, "Too many Canvas renewals. Try again later or reconnect in Copilot.")
      break
    case "forbidden":
      status(response, 403, "Repository access was denied.")
      break
    case "hidden":
      status(response, 404, "Canvas repository or branch was not found.")
      break
    case "excluded":
      response.status(404).json({
        error: "Hub has not discovered a reviewable prototype on this branch.",
        registrationReason: "branch_not_reviewable",
      })
      break
  }
}

function learningsOff(response: Response) {
  response
    .status(404)
    .json({ code: "learnings_off", error: "Learnings are off for this repository." })
}

export function canvasRoutes(
  applicationOrigin: string,
  product: WorkspaceProductRouteDependencies & {
    getRepositoryPermission?: GetCanvasRepositoryPermission
  },
  agentVisualCritic?: AgentVisualCriticRouteDependencies,
  publicSharing?: PublicSharingService,
  learning?: Pick<AgentConnectionRouteDependencies, "databaseUrl" | "learning">,
  templateStorage?: Pick<ArtifactStorage, "read">,
) {
  const router = express.Router()
  const browserMutation = requireOrigin(applicationOrigin)

  async function dependencies() {
    const { prisma } = await import("../../../integrations/prisma/index.ts")
    const authority = createCanvasAuthorization(
      prisma,
      product.getRepositoryPermission?.bind(product),
    )
    return {
      prisma,
      authority,
      pairings: createCanvasPairings(prisma, authority),
      connections: createCanvasConnections(prisma, authority, applicationOrigin),
    }
  }
  type Dependencies = Awaited<ReturnType<typeof dependencies>>

  function handler(
    handle: (request: Request, response: Response, services: Dependencies) => Promise<void>,
  ): RequestHandler {
    return async (request, response, next) => {
      try {
        await handle(request, response, await dependencies())
      } catch (error) {
        if (error instanceof GitHubProviderRequestError) {
          status(response, 503, "Repository access could not be verified. Try again.")
          return
        }
        next(error)
      }
    }
  }

  async function browser(request: Request, services: Dependencies) {
    const cookie = readHubSessionCookie(request)
    return cookie ? services.authority.browser(canvasDigest(cookie)) : null
  }

  function approval(approve: boolean) {
    return handler(async (request, response, services) => {
      const code = request.params.userCode
      if (typeof code !== "string" || !userCodePattern.test(code)) {
        status(response, 404, "Canvas pairing was not found.")
        return
      }
      const session = await browser(request, services)
      if (!session) return browserSessionRequired(response)
      const result = await services.pairings.approval(code, session, approve)
      if (!result) return browserSessionRequired(response)
      if (result.status === "expired") {
        status(
          response,
          410,
          "This code is expired or already used. Start a new connection in Copilot.",
        )
      } else if (result.status === "hidden") {
        status(
          response,
          404,
          "This repository is not connected to Hub or is not available to your signed-in account.",
        )
      } else {
        const { code, repository, expiresAt } = result
        response.json({ code, repository, expiresAt })
      }
    })
  }

  router.get("/approvals/:userCode", approval(false))
  router.post("/approvals/:userCode", browserMutation, approval(true))
  router.get(
    "/connections",
    handler(async (request, response, services) => {
      const session = await browser(request, services)
      const result = session && (await services.connections.list(session))
      if (!result) return browserSessionRequired(response)
      response.json({
        viewerId: result.viewerId,
        connections: result.connections.map(({ id, repository, expiresAt, inactiveAt }) => ({
          id,
          repository: repository.nameWithOwner,
          expiresAt,
          inactiveAt,
        })),
      })
    }),
  )
  router.delete(
    "/connections/:connectionId",
    browserMutation,
    handler(async (request, response, services) => {
      const session = await browser(request, services)
      if (!session) return browserSessionRequired(response)
      const rawId = request.params.connectionId
      const id = Number(rawId)
      if (typeof rawId !== "string" || !/^[1-9]\d{0,9}$/.test(rawId) || id > 2_147_483_647) {
        return badRequest(response)
      }
      const revoked = await services.connections.revokeBrowser(id, session)
      if (revoked === null) return browserSessionRequired(response)
      if (!revoked) {
        status(response, 404, "Canvas connection was not found.")
        return
      }
      response.status(204).end()
    }),
  )

  // Keep the extension's secret-bearing endpoints out of browser fetches, including same-origin ones.
  router.use((request, response, next) => {
    response.set("X-Replica-Canvas-Version", "1")
    const version = request.get("X-Replica-Canvas-Version")
    if (version && version !== "1") {
      response.status(409).json({
        code: "incompatible_canvas_interface",
        error:
          "This plugin and Hub do not support the same Canvas interface. Update to compatible releases.",
      })
      return
    }
    // Node's fetch also supplies Sec-Fetch-Mode; the request site identifies browser fetches.
    if (request.get("Sec-Fetch-Site") || request.get("Origin")) {
      status(response, 403, "Use your Replica extension to access this endpoint.")
      return
    }
    next()
  })

  // Extensions that ignore rotated refresh tokens would keep reusing a retired one, so they pair
  // without renewal instead.
  function rotatesRefreshTokens(request: Request) {
    return request.get("X-Replica-Canvas-Refresh-Rotation") === "1"
  }

  const json = express.json({ limit: "4kb", strict: true })
  function limit(operation: string, maximum: number): RequestHandler {
    return async (request, response, next) => {
      try {
        const { prisma } = await dependencies()
        const result = await reserveAuthenticationRateLimit(prisma, {
          operation,
          subjectDigest: client(request),
          auditFirstDenial: false,
          limit: maximum,
          windowSeconds: 60,
        })
        if (result.allowed) {
          next()
          return
        }
        response
          .set("Retry-After", "60")
          .status(429)
          .json({
            code: "rate_limited",
            retryAfter: 60,
            errors: ["Too many Canvas requests. Wait before trying again."],
          })
      } catch (error) {
        next(error)
      }
    }
  }

  const { templates } = product
  if (templates) {
    router.get(
      "/templates",
      handleTemplatesGet({
        load: dependencies,
        findBuild: (viewer, repositoryId) => templates.findBuild(viewer, repositoryId),
        isRepositoryVisible: (viewer, repositoryId) =>
          product.isRepositoryVisible(viewer, repositoryId),
        storage: templates.storage ?? templateStorage,
      }),
    )
  }

  const { canvasReviewComments } = product
  if (canvasReviewComments) {
    router.use(
      "/repositories/:repositoryId",
      canvasReviewRoutes({
        applicationOrigin,
        load: dependencies,
        limit,
        product: {
          canvasReviewComments,
          searchReviewMentions: product.searchReviewMentions,
          isPrototypeReviewable: product.isPrototypeReviewable,
          isRepositoryVisible: (viewer, repositoryId) =>
            product.isRepositoryVisible(viewer, repositoryId),
        },
      }),
    )
  }

  if (product.authorizeCanvasMutation) {
    const authorizeCanvasMutation = product.authorizeCanvasMutation.bind(product)
    router.use(
      "/repositories/:repositoryId",
      canvasImprovementNoteRoutes({
        load: dependencies,
        limit,
        product: {
          authorizeCanvasMutation,
          isRepositoryVisible: (viewer, repositoryId) =>
            product.isRepositoryVisible(viewer, repositoryId),
        },
      }),
    )
  }
  router.post(
    "/learnings/recall",
    handler(async (request, response, { prisma }) => {
      const scope = await authorizeCanvasRequest(request, response, dependencies, false)
      if (!scope) return
      // Recall runs before every prompt, so limit each connection rather than a shared address.
      const allowed = await reserveAuthenticationRateLimit(prisma, {
        operation: "canvas-learning-recall",
        subjectDigest: canvasDigest(`canvas-connection:${scope.grantId}`),
        auditFirstDenial: false,
        limit: 30,
        windowSeconds: 60,
      })
      if (!allowed.allowed) {
        response
          .set("Retry-After", "60")
          .status(429)
          .json({
            code: "rate_limited",
            retryAfter: 60,
            errors: ["Too many Canvas requests. Wait before trying again."],
          })
        return
      }
      const githubRepositoryId = scope.repository.githubRepositoryId
      // Hub-hosted learnings need a GitHub repository; a local checkout keeps its own.
      if (!learning || githubRepositoryId === null) return learningsOff(response)
      const result = await recallCanvasLearnings({
        ...learning,
        repository: { id: scope.repository.id, githubRepositoryId },
        connectionId: scope.grantId,
      })
      if (result.status === "off") return learningsOff(response)
      if (result.status === "unavailable") {
        // A busy or slow store is routine; anything else points to a broken deployment.
        if (!["busy", "timeout"].includes(result.reason))
          request.log.warn({ reason: result.reason }, "Canvas learning recall failed")
        status(response, 503, "Hub could not recall learnings. Try again.")
        return
      }
      if (
        !(await confirmCanvasRead(
          response,
          prisma,
          (viewer, id) => product.isRepositoryVisible(viewer, id),
          scope,
        ))
      )
        return
      response.json({ text: result.text, memories: [...result.memories] } satisfies CanvasRecall)
    }),
  )

  if (publicSharing) {
    router.use(
      "/repositories/:repositoryId",
      canvasShareLinkRoutes({
        applicationOrigin,
        load: dependencies,
        limit,
        sharing: publicSharing,
        isRepositoryVisible: (viewer, repositoryId) =>
          product.isRepositoryVisible(viewer, repositoryId),
      }),
    )
  }

  if (agentVisualCritic) {
    async function authorizeEvaluationBody(
      request: Request,
      response: Response,
      next: Parameters<RequestHandler>[2],
    ) {
      try {
        const { connections } = await dependencies()
        const result = await connections.authorizeEvaluationCredential(accessToken(request))
        if (result.status === "ok") {
          next()
          return
        }
        if (result.status === "forbidden") {
          status(response, 403, "Repository write access is required for prototype evaluation.")
          return
        }
        status(response, 401, "Canvas connection is no longer active.")
      } catch (error) {
        next(error)
      }
    }
    router.post(
      "/decision-model/evaluations",
      limit("canvas-decision-evaluation-request", 30),
      authorizeEvaluationBody,
      express.json({ limit: "24mb", strict: true }),
      handler(async (request, response, { connections }) => {
        const route = handleAgentVisualCriticPost({
          ...agentVisualCritic,
          async authorize(input) {
            const result = await connections.authorizeEvaluation(input.token, input)
            if (result.status === "ok") return result.data
            if (result.status === "forbidden") {
              throw new DecisionModelError(
                403,
                "access_denied",
                "Repository write access is required for prototype evaluation.",
              )
            }
            if (result.status === "hidden" || result.status === "excluded") {
              throw new DecisionModelError(
                404,
                "repository_not_found",
                "The prototype evaluation target was not found.",
              )
            }
            throw new DecisionModelError(
              401,
              "access_denied",
              "Canvas connection is no longer active.",
            )
          },
        })
        await route(request, response, (error) => {
          throw error
        })
      }),
    )
  }

  router.post(
    "/pairings",
    limit("canvas-pairing-start", 10),
    json,
    handler(async (request, response, { pairings }) => {
      const parsed = startSchema.safeParse(request.body)
      if (!parsed.success) return badRequest(response)
      const result = await pairings.start(
        parsed.data.repository,
        parsed.data.renewable === true && rotatesRefreshTokens(request),
      )
      response.status(201).json({
        ...result,
        verificationUrl: new URL(`/canvas/pair/${result.userCode}`, applicationOrigin).href,
      })
    }),
  )
  router.post(
    "/pairings/token",
    limit("canvas-pairing-poll", 60),
    json,
    handler(async (request, response, { pairings }) => {
      const parsed = pollSchema.safeParse(request.body)
      if (!parsed.success) return badRequest(response)
      response.json(await pairings.consume(parsed.data.device_code, client(request)))
    }),
  )
  router.post(
    "/connection/renewal",
    limit("canvas-renewal", 60),
    json,
    handler(async (request, response, { connections }) => {
      const parsed = renewalSchema.safeParse(request.body)
      if (!parsed.success) return badRequest(response)
      if (!rotatesRefreshTokens(request)) {
        status(response, 401, "Update the Replica extension before reconnecting to Hub.")
        return
      }
      scopedResult(response, await connections.renew(parsed.data.refresh_token, client(request)))
    }),
  )
  router.delete(
    "/connection/renewal",
    limit("canvas-renewal", 60),
    json,
    handler(async (request, response, { connections }) => {
      const parsed = renewalSchema.safeParse(request.body)
      if (!parsed.success) return badRequest(response)
      await connections.revokeDevice(parsed.data.refresh_token, true, client(request))
      response.status(204).end()
    }),
  )
  router.get(
    "/connection",
    handler(async (request, response, { connections }) => {
      const parsed = connectionQuery.safeParse(request.query)
      if (!parsed.success) return badRequest(response)
      scopedResult(
        response,
        await connections.read(accessToken(request), {
          repositoryId: parsed.data.repository_github_id,
          interactive: request.get("X-Replica-Canvas-Activity") === "interactive",
        }),
      )
    }),
  )
  router.patch(
    "/connection",
    handler(async (request, response, { connections }) => {
      const parsed = connectionQuery.safeParse(request.query)
      if (!parsed.success) return badRequest(response)
      scopedResult(
        response,
        await connections.read(accessToken(request), {
          repositoryId: parsed.data.repository_github_id,
          interactive: true,
          activityOnly: true,
        }),
      )
    }),
  )
  router.delete(
    "/connection",
    limit("canvas-revoke", 60),
    handler(async (request, response, { connections }) => {
      if (await connections.revokeDevice(accessToken(request), false, client(request))) {
        response.status(204).end()
      } else {
        scopedResult(response, { status: "unauthorized" })
      }
    }),
  )
  router.get(
    "/prototype",
    handler(async (request, response, { connections }) => {
      const parsed = prototypeQuery.safeParse(request.query)
      if (!parsed.success) return badRequest(response)
      const result = await connections.read(accessToken(request), {
        repositoryId: parsed.data.repository_github_id,
        branch: parsed.data.branch,
        interactive: request.get("X-Replica-Canvas-Activity") === "interactive",
      })
      if (result.status !== "ok" || !publicSharing) return scopedResult(response, result)
      const [enabled, passwordRequirement] = await Promise.all([
        publicSharing.isEnabled(),
        publicSharing.getPasswordRequirement(),
      ])
      const canPublish = "canPublish" in result.data && result.data.canPublish
      scopedResult(response, {
        status: "ok",
        data: {
          ...result.data,
          publicSharingEnabled: enabled,
          canManageShareLinks: enabled && canPublish,
          publicShareOrigin: publicSharing.publicShareOrigin ?? null,
          // The extension needs the deployment's options to show its disabled state too.
          shareLinkExpirationOptions: shareLinkExpirations(publicSharing.maximumDays),
          // Null when links can't have a password; otherwise whether creating one needs it.
          shareLinkPasswordRequirement: passwordRequirement,
        },
      })
    }),
  )
  router.patch("/prototype", unavailable)
  router.put("/prototype", unavailable)
  return router
}
