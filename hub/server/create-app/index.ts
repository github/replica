import express from "express"
import { relative, resolve, sep } from "node:path"

import { authenticationSecurity } from "../integrations/express/authentication-security/index.ts"
import { handleError } from "../integrations/express/handle-error/index.ts"
import {
  sameSitePreviewReaderSetting,
  secureHubSessionCookieSetting,
} from "../integrations/express/hub-session-cookie-name/index.ts"
import { rejectSameSiteApiRequests } from "../integrations/express/reject-same-site-api-requests/index.ts"
import { respondNotFound } from "../integrations/express/respond-not-found/index.ts"
import { createRequestLogger } from "../integrations/pino/create-request-logger/index.ts"
import { routes } from "../routes/index.ts"

import type { CreateAppOptions } from "./types.ts"

// Vite names every build asset after its content hash, so a deploy never changes one in place.
const hashedBuildAsset = /^assets\/[^/]+-[A-Za-z0-9_-]{8}\.[a-z0-9]+$/

/** Give every endpoint the same request logging and safe error responses. */
export function createApp({
  agentConnections,
  agentVisualCritic,
  authentication,
  broadcast,
  githubSetup,
  githubWebhooks,
  clientDirectory,
  copilotConnection,
  decisionModels,
  isReady,
  learnings,
  logger,
  preview,
  privatePreview,
  product,
  publicSharing,
  trustedProxyHops = 0,
}: CreateAppOptions = {}) {
  const app = express()
  app.disable("x-powered-by")
  app.set("trust proxy", trustedProxyHops)
  app.set(secureHubSessionCookieSetting, authentication?.signOut.secureCookie === true)
  app.use(createRequestLogger(logger))
  // Any site could otherwise frame signed-in Hub pages, including one-click approvals. Routes that
  // must be framed, such as the inline launch shell and Build origins, replace both headers.
  app.use((_request, response, next) => {
    response.setHeader("Content-Security-Policy", "frame-ancestors 'none'")
    response.setHeader("X-Frame-Options", "DENY")
    response.setHeader("X-Content-Type-Options", "nosniff")
    response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin")
    next()
  })
  if (privatePreview) {
    app.set(sameSitePreviewReaderSetting, true)
    app.use("/api", rejectSameSiteApiRequests(privatePreview.settings.readerOrigin))
  }
  app.use(
    [
      "/api/canvas",
      "/api/agent-connections",
      "/api/learnings",
      "/authorize",
      "/register",
      "/token",
      "/revoke",
      "/mcp",
      "/api/auth",
      "/canvas/pair",
      "/agents/approve",
      "/api/administrators",
      "/api/copilot-connection",
      "/api/session-revocation",
      "/api/security-audits",
      "/api/workspace",
      "/api/notifications",
      "/api/repositories",
      "/api/shared",
      "/__replica/authorize",
      "/__replica/share/authorize",
      "/api/settings",
    ],
    authenticationSecurity(),
  )
  app.use(
    /^(?!\/mcp\/repositories\/[^/]+\/?$)(?!\/api\/(?:copilot-connection|learnings|notifications|private-preview)(?:\/|$))(?!\/api\/(?:product\/sharing-settings|settings\/prototype-publishing)(?:\/|$))(?!\/api\/repositories\/[^/]+\/(?:learnings|decision-model|analytics|prototype-management)(?:\/|$))(?!\/api\/(?:auth|canvas|administrators\/authorizations|session-revocation\/authorizations|github\/webhooks)(?:\/|$))(?!\/api\/repositories\/[^/]+\/prototypes\/[^/]+(?:\/review-comments(?:\/|$)|\/share-links(?:\/|$)|\/?$)).*/i,
    express.json(),
  )

  routes(app, {
    agentConnections,
    agentVisualCritic,
    authentication,
    broadcast,
    copilotConnection,
    decisionModels,
    githubSetup,
    githubWebhooks,
    isReady,
    learnings,
    logger,
    preview,
    privatePreview,
    product,
    publicSharing,
  })
  app.use("/api", respondNotFound)
  if (clientDirectory) {
    const directory = resolve(clientDirectory)
    app.use(
      express.static(directory, {
        dotfiles: "deny",
        index: false,
        redirect: false,
        setHeaders(response, path) {
          if (hashedBuildAsset.test(relative(directory, path).split(sep).join("/"))) {
            response.setHeader("Cache-Control", "public, max-age=31536000, immutable")
          }
        },
      }),
    )
    app.get("/{*path}", (request, response, next) => {
      const acceptsHtml = request
        .get("accept")
        ?.split(",")
        .some((type) => type.split(";")[0]?.trim() === "text/html")
      if (
        !acceptsHtml ||
        !request.accepts("html") ||
        request.path.split("/").some((part) => part.includes("."))
      ) {
        next()
        return
      }
      if (!response.hasHeader("Cache-Control")) response.setHeader("Cache-Control", "no-cache")
      response.sendFile("index.html", { root: directory, dotfiles: "deny" })
    })
  }
  app.use(respondNotFound)
  app.use(handleError)

  return app
}
