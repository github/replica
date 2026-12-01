import type { RequestHandler } from "express"

import {
  LEGACY_PREVIEW_BRIDGE_PATHS,
  PREVIEW_BRIDGE_PATH,
} from "../../../../domains/build-preview/inject-preview-bridge/constants.ts"
import { readBuildPreviewFile } from "../../../../domains/build-preview/read-build-preview-file/index.ts"
import { readPreviewBuildId } from "../../../../domains/build-preview/read-preview-build-id/index.ts"
import { readPreviewSession } from "../../../../domains/build-preview/read-preview-session/index.ts"
import { readTemplateScreenshotPath } from "../../../../domains/build-preview/template-screenshot-path/index.ts"
import { reserveBuildPreviewBytes } from "../../../../domains/build-preview/reserve-build-preview-bytes/index.ts"
import { readSharePreviewSession } from "../../../../domains/public-sharing/read-share-preview-session/index.ts"
import { previewCookieName } from "../../../../integrations/express/preview-cookie-name/index.ts"
import { readCookieValues } from "../../../../integrations/express/read-cookie-values/index.ts"
import { trackResponseReservations } from "../../../../integrations/express/track-response-reservations/index.ts"
import { isSecurePreviewOrigin } from "../../../../utils/is-secure-preview-origin/index.ts"
import type { BuildPreviewRouteDependencies } from "../../types.ts"

function setSecurityHeaders(
  response: Parameters<RequestHandler>[1],
  applicationOrigin: string,
  sharedScreenshot: boolean,
) {
  response.removeHeader("X-Frame-Options")
  response.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'self' data: blob:",
      "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self'",
      `frame-ancestors ${applicationOrigin}`,
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; "),
  )
  response.setHeader(
    "Cross-Origin-Resource-Policy",
    sharedScreenshot ? "cross-origin" : "same-origin",
  )
  response.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
  response.setHeader("Referrer-Policy", "no-referrer")
  response.setHeader("X-Content-Type-Options", "nosniff")
}

export function get(
  dependencies: BuildPreviewRouteDependencies,
  canReadTemplate?: (
    sessionDigest: string,
    repository: { id: string; local: boolean },
  ) => Promise<boolean>,
): RequestHandler {
  async function authorizePrivate(
    session: NonNullable<ReturnType<typeof readPreviewSession>>,
    buildId: string,
  ) {
    if (!session.t && !(await dependencies.restoreSession?.(session.s))) return false
    const target = await dependencies.findTargetById(buildId, session.t ? "template" : "preview")
    return session.t
      ? Boolean(
          target?.templateRepository &&
          (await canReadTemplate?.(session.s, target.templateRepository)),
        )
      : Boolean(target)
  }

  const secureCookies = isSecurePreviewOrigin(dependencies.previewBaseOrigin)
  const previewCookie = previewCookieName("preview", secureCookies)
  const shareCookie = previewCookieName("share", secureCookies)

  return async (request, response, next) => {
    const reservations = trackResponseReservations(response, reserveBuildPreviewBytes)
    try {
      const buildId = readPreviewBuildId(request.get("host"), dependencies.previewBaseOrigin)
      if (!buildId) {
        next()
        return
      }
      // Without the `__Host-` prefix a sibling Build host can add a same-named cookie, so every
      // value is tried and only one signed for this Build is used.
      const authenticated = readCookieValues(request, previewCookie)
        .map((value) => readPreviewSession(value, buildId, dependencies.encryptionKey))
        .find((session) => session !== null)
      const shareSession = readCookieValues(request, shareCookie)
        .map((value) => readSharePreviewSession(value, buildId, dependencies.encryptionKey))
        .find((session) => session !== null)
      const privateAuthorized = authenticated && (await authorizePrivate(authenticated, buildId))
      const publicLink =
        !privateAuthorized && shareSession && dependencies.readAvailableShareLink
          ? await dependencies.readAvailableShareLink(shareSession.s, buildId)
          : null
      if (!privateAuthorized && !publicLink) {
        response.status(404).end()
        return
      }
      const templateScreenshot = readTemplateScreenshotPath(request.path)
      if (
        templateScreenshot &&
        templateScreenshot !== "screenshots/desktop.png" &&
        !(privateAuthorized && authenticated && authenticated.t)
      ) {
        response.status(404).end()
        return
      }
      const screenshot =
        templateScreenshot ||
        request.path === "/__replica/screenshots/desktop.png" ||
        request.path === "/__replica/screenshots/narrow.png"
      setSecurityHeaders(
        response,
        dependencies.applicationOrigin,
        Boolean(privateAuthorized && screenshot),
      )

      if (
        request.path === PREVIEW_BRIDGE_PATH ||
        LEGACY_PREVIEW_BRIDGE_PATHS.includes(request.path)
      ) {
        const reviewSource = (dependencies.reviewBridgeSource ?? "")
          .replace('"__REPLICA_HUB_ORIGIN__"', JSON.stringify(dependencies.applicationOrigin))
          .replace(
            '"__REPLICA_REVIEW_ENABLED__"',
            JSON.stringify(String(Boolean(privateAuthorized && authenticated && !authenticated.t))),
          )
        const source = `${reviewSource}\n${dependencies.bridgeSource};ReplicaHostedPreviewBridge.installHostedBridge(${JSON.stringify(dependencies.applicationOrigin)});`
        // The source varies with the viewer's session, so a cached copy could outlive it.
        response.setHeader("Cache-Control", "private, no-store")
        response.type("text/javascript").send(source)
        return
      }

      const file = await readBuildPreviewFile(
        {
          acceptsHtml: Boolean(request.accepts("html")),
          buildId,
          distOnly: publicLink?.hosted,
          reportMount: Boolean(privateAuthorized),
          requestPath: request.path,
        },
        {
          ...dependencies,
          reserveBytes: reservations.reserve,
        },
      )
      if (response.destroyed) return
      if (file.status !== "ok") {
        response.status(file.status === "not-found" ? 404 : 503).end()
        return
      }
      if (
        !privateAuthorized &&
        shareSession &&
        (!dependencies.readAvailableShareLink ||
          !(await dependencies.readAvailableShareLink(shareSession.s, buildId)))
      ) {
        response.status(404).end()
        return
      }
      if (
        privateAuthorized &&
        (!authenticated || !(await authorizePrivate(authenticated, buildId)))
      ) {
        response.status(404).end()
        return
      }
      response.setHeader(
        "Cache-Control",
        publicLink || (templateScreenshot && authenticated && authenticated.t)
          ? "private, no-store"
          : // Browsers revalidate every file, so a revoked viewer cannot keep reading cached copies.
            "private, no-cache",
      )
      response.setHeader("Content-Type", file.contentType)
      // send() adds an ETag and answers a matching conditional request with 304.
      response.send(Buffer.from(file.bytes.buffer, file.bytes.byteOffset, file.bytes.byteLength))
    } catch (error) {
      next(error)
    } finally {
      reservations.settle()
    }
  }
}
